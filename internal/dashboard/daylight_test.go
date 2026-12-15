package dashboard

import (
	"encoding/json"
	"testing"
	"time"

	"example.com/nas-wallboard/internal/model"
)

func solarForecast(t *testing.T, date string) model.WeatherForecast {
	t.Helper()
	var day model.WeatherForecast
	if err := json.Unmarshal([]byte(`{"start_at":"`+date+`T00:00:00+08:00","end_at":"`+date+`T23:59:59+08:00","sunrise":"`+date+`T06:13:00+08:00","sunset":"`+date+`T18:02:00+08:00","condition":"晴","condition_code":"100","temperature_min":24,"temperature_max":32}`), &day); err != nil {
		t.Fatal(err)
	}
	return day
}

func TestDaylightIconsUseLocationSunTimesAndBoundaryInstants(t *testing.T) {
	for _, tc := range []struct{ at, want string }{
		{"2026-10-11T06:12:59+08:00", "weather-moon"},
		{"2026-10-11T06:13:00+08:00", "weather-sunny"},
		{"2026-10-11T18:01:59+08:00", "weather-sunny"},
		{"2026-10-11T18:02:00+08:00", "weather-moon"},
		{"2026-10-11T23:30:00+08:00", "weather-moon"},
	} {
		t.Run(tc.at, func(t *testing.T) {
			now, _ := time.Parse(time.RFC3339, tc.at)
			weather := reminderWeather(now)
			day := solarForecast(t, "2026-10-11")
			weather.TodayForecast = &day
			// The NAS's UTC clock must not be mistaken for the location's date.
			activity, _ := buildReminderActivity(t, weather, now.UTC())
			if activity.Icon != tc.want || activity.ForecastHours == nil {
				t.Fatalf("wrong sun boundary/current icon: activity=%s hours=%#v want=%s", activity.Icon, activity.ForecastHours, tc.want)
			}
		})
	}
}

func TestDaylightIconsKeepCrossMidnightSlotsOnTheirOwnCalendar(t *testing.T) {
	now := time.Date(2026, 10, 11, 22, 0, 0, 0, time.FixedZone("", 8*3600))
	weather := reminderWeather(now)
	day := solarForecast(t, "2026-10-11")
	weather.TodayForecast, weather.Forecasts = &day, []model.WeatherForecast{solarForecast(t, "2026-10-12")}
	for i := range weather.Hourly {
		weather.Hourly[i].Condition, weather.Hourly[i].ConditionCode, weather.Hourly[i].PrecipitationProbability = "晴", "100", 0
	}
	activity, _ := buildReminderActivity(t, weather, now.UTC())
	want := []string{"weather-moon", "weather-moon", "weather-moon", "weather-moon", "weather-sunny", "weather-sunny"}
	if activity.ForecastHours == nil || len(*activity.ForecastHours) != len(want) {
		t.Fatal("hourly data absent")
	}
	for i, hour := range *activity.ForecastHours {
		if hour.Icon != want[i] {
			t.Errorf("%s: got %s want %s", hour.Label, hour.Icon, want[i])
		}
	}
}

func TestDaylightIconsNeverGuessFromMissingOrStaleSunData(t *testing.T) {
	now := time.Date(2026, 10, 11, 22, 0, 0, 0, time.FixedZone("", 8*3600))
	for _, stale := range []bool{false, true} {
		weather := reminderWeather(now)
		if stale {
			day := solarForecast(t, "2026-10-11")
			weather.TodayForecast = &day
			weather.Components.Forecast.Stale = true
		}
		activity, _ := buildReminderActivity(t, weather, now)
		if activity.Icon != "weather-sunny" {
			t.Fatalf("guessed night from wall clock or stale astronomy: %s", activity.Icon)
		}
	}
}

func TestExplicitClearNightCodeDoesNotRequireGuessedSunTimes(t *testing.T) {
	now := time.Date(2026, 10, 11, 22, 0, 0, 0, time.UTC)
	weather := reminderWeather(now)
	weather.ConditionCode = "150"
	weather.Components.Forecast.Stale = true
	for i := range weather.Hourly {
		weather.Hourly[i].ConditionCode, weather.Hourly[i].PrecipitationProbability = "150", 0
	}
	activity, _ := buildReminderActivity(t, weather, now)
	if activity.Icon != "weather-moon" || activity.ForecastHours == nil {
		t.Fatalf("explicit clear night ignored: %+v", activity)
	}
	for _, hour := range *activity.ForecastHours {
		if hour.Icon != "weather-moon" {
			t.Fatalf("explicit clear-night hourly sample became sun: %+v", hour)
		}
	}
}

func TestWeatherLightTracksLocalDayWithoutChangingWeather(t *testing.T) {
	day := solarForecast(t, "2026-10-11")
	for _, tc := range []struct {
		offset time.Duration
		phase  string
	}{
		{-time.Second, "night"}, {0, "dawn"}, {time.Hour - time.Second, "dawn"},
		{time.Hour, "day"}, {day.Sunset.Sub(day.Sunrise) - time.Hour, "dusk"},
		{day.Sunset.Sub(day.Sunrise) - time.Second, "dusk"}, {day.Sunset.Sub(day.Sunrise), "night"},
	} {
		now := day.Sunrise.Add(tc.offset)
		w := reminderWeather(now)
		w.TodayForecast = &day
		w.ConditionCode, w.Condition = "305", "小雨"
		a, _ := buildReminderActivity(t, w, now.UTC())
		if a.LightPhase != tc.phase || a.Icon != "weather-rain" {
			t.Errorf("%v: got %q/%q, want rain in %s", now, a.Icon, a.LightPhase, tc.phase)
		}
	}
}

func TestWeatherLightUsesLocalSunTimesAcrossMidnight(t *testing.T) {
	day := solarForecast(t, "2026-10-11")
	tomorrow := solarForecast(t, "2026-10-12")
	now := day.StartAt.Add(22 * time.Hour)
	w := calmTurningWeather(now)
	w.TodayForecast, w.Forecasts = &day, []model.WeatherForecast{tomorrow}
	for i := range w.Hourly {
		w.Hourly[i].ConditionCode, w.Hourly[i].Condition = "101", "多云"
	}
	a, _ := buildReminderActivity(t, w, now.UTC())
	phases := []string{"night", "night", "night", "night", "dawn", "day"}
	if a.ForecastHours == nil || len(*a.ForecastHours) != len(phases) {
		t.Fatal("expected six future hours")
	}
	for i, h := range *a.ForecastHours {
		want := phases[i]
		if h.LightPhase != want || h.Icon != "weather-cloudy" {
			t.Fatalf("unexpected phase at %s: %+v, want %s", h.Label, h, want)
		}
	}
	w.Components.Forecast.Stale = true
	a, _ = buildReminderActivity(t, w, now.UTC())
	if a.LightPhase != "" || (*a.ForecastHours)[0].LightPhase != "" {
		t.Fatal("stale astronomy guessed a time of day")
	}
	w.ConditionCode, w.Condition = "151", "多云"
	a, _ = buildReminderActivity(t, w, now.UTC())
	if a.LightPhase != "night" || a.Icon != "weather-cloudy" {
		t.Fatal("explicit cloudy night lost")
	}
}
