package dashboard

import (
	"strings"
	"time"

	"example.com/nas-wallboard/internal/model"
)

// The weather location owns the calendar. Each forecast hour can be on a
// different local date, so never infer its light from the NAS or desktop clock.
func weatherLightAt(code string, weather model.WeatherStatus, at time.Time) string {
	switch strings.TrimSpace(code) {
	case "150", "151", "152", "153", "350", "351", "456", "457":
		return "night"
	}
	if weather.Components == nil || !weatherComponentAvailable(weather.Components.Forecast) {
		return ""
	}
	if day := weather.TodayForecast; day != nil && sameLocalDate(day.StartAt, at) {
		return solarLight(*day, at)
	}
	for _, day := range weather.Forecasts {
		if sameLocalDate(day.StartAt, at) {
			return solarLight(day, at)
		}
	}
	return ""
}

func solarLight(day model.WeatherForecast, at time.Time) string {
	rise, set := day.Sunrise, day.Sunset
	if rise.IsZero() || set.IsZero() || !rise.Before(set) || !sameLocalDate(day.StartAt, rise) || !sameLocalDate(day.StartAt, set) {
		return ""
	}
	// Keep the two one-hour bands separate even on very short winter days.
	edge := min(time.Hour, set.Sub(rise)/2)
	switch {
	case at.Before(rise) || !at.Before(set):
		return "night"
	case at.Before(rise.Add(edge)):
		return "dawn"
	case !at.Before(set.Add(-edge)):
		return "dusk"
	default:
		return "day"
	}
}

// Older desktop clients still rely on the distinct clear-night icon.
func lightIcon(icon, phase string) string {
	if icon == string(weatherClear) && phase == "night" {
		return "weather-moon"
	}
	return icon
}
