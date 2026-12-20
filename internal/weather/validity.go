package weather

import (
	"errors"
	"math"
	"strconv"
	"strings"
	"time"

	"example.com/nas-wallboard/internal/model"
)

func parseWeatherTime(value string) (time.Time, error) {
	for _, layout := range []string{time.RFC3339Nano, "2006-01-02T15:04Z07:00"} {
		if stamp, err := time.Parse(layout, strings.TrimSpace(value)); err == nil {
			return stamp, nil
		}
	}
	return time.Time{}, errors.New("invalid weather time")
}

func earlier(first, second time.Time) time.Time {
	if second.Before(first) {
		return second
	}
	return first
}

// The API's localTime offset is the forecast location's calendar, not the NAS's.
func futureDaily(start, end, now time.Time) bool {
	if !end.After(now) {
		return false
	}
	local := now.In(start.Location())
	today := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, start.Location())
	day := time.Date(start.Year(), start.Month(), start.Day(), 0, 0, 0, 0, start.Location())
	return day.After(today)
}

func currentDaily(start, end, now time.Time) bool {
	if start.IsZero() || !end.After(now) || start.After(now) {
		return false
	}
	local := now.In(start.Location())
	return start.Year() == local.Year() && start.YearDay() == local.YearDay()
}

// Astronomy is optional. Invalid or polar-day/missing events must not invalidate
// otherwise useful weather or invent a fixed sunrise/sunset for the location.
func dailySunTimes(start, end time.Time, sunrise, sunset string) (time.Time, time.Time) {
	rise, riseErr := parseWeatherTime(sunrise)
	set, setErr := parseWeatherTime(sunset)
	if riseErr != nil || setErr != nil || !rise.Before(set) || rise.Before(start) || !set.Before(end) {
		return time.Time{}, time.Time{}
	}
	for _, stamp := range []time.Time{rise, set} {
		local := stamp.In(start.Location())
		if local.Year() != start.Year() || local.YearDay() != start.YearDay() {
			return time.Time{}, time.Time{}
		}
	}
	return rise, set
}

func parseRainPoints(raw []minutelyPrecipitation, now time.Time) ([]model.RainPoint, error) {
	if len(raw) == 0 {
		return nil, errors.New("rain forecast has no samples")
	}
	points := make([]model.RainPoint, 0, len(raw))
	for index, point := range raw {
		at, err := parseWeatherTime(point.FXTime)
		if err != nil {
			return nil, errors.New("rain forecast has invalid sample time")
		}
		amount, err := strconv.ParseFloat(strings.TrimSpace(point.Precip), 64)
		if err != nil || math.IsNaN(amount) || math.IsInf(amount, 0) || amount < 0 {
			return nil, errors.New("rain forecast has invalid precipitation")
		}
		if index > 0 && at.Sub(points[index-1].At) != 5*time.Minute {
			return nil, errors.New("rain forecast sample sequence unavailable")
		}
		points = append(points, model.RainPoint{At: at, Amount: amount, Kind: strings.ToLower(strings.TrimSpace(point.Type))})
	}
	if points[0].At.After(now.Add(5*time.Minute)) || !points[len(points)-1].At.Add(5*time.Minute).After(now) {
		return nil, errors.New("rain forecast does not cover the present")
	}
	return points, nil
}

func rainSummaryAt(points []model.RainPoint, now time.Time) string {
	first := 0
	for first < len(points) && !points[first].At.Add(5*time.Minute).After(now) {
		first++
	}
	points = points[first:]
	if len(points) == 0 {
		return ""
	}
	for start := 0; start+minRainSamples <= len(points); start++ {
		if !stableRain(points[start:]) {
			continue
		}
		minutes := int(math.Ceil(points[start].At.Sub(now).Minutes()))
		switch {
		case minutes <= 0:
			return "当前可能有雨"
		case minutes <= 20:
			return "短时可能有雨"
		case minutes <= 50:
			return "约半小时后可能有雨"
		case minutes <= 80:
			return "约1小时后可能有雨"
		default:
			return "未来2小时可能有雨"
		}
	}
	for _, point := range points {
		if point.Amount > 0 {
			return "局部可能有雨"
		}
	}
	if points[len(points)-1].At.Add(5*time.Minute).Sub(now) < 120*time.Minute {
		return "暂未见明显降雨"
	}
	return "未来2小时无明显降雨"
}

// ProjectAt derives display values from retained valid times without upstream
// requests or renewing success timestamps. It does not mutate cached slices.
func ProjectAt(value model.WeatherStatus, now time.Time) model.WeatherStatus {
	if value.Components != nil {
		copy := *value.Components
		if copy.Hourly != nil {
			hourly := *copy.Hourly
			copy.Hourly = &hourly
		}
		value.Components = &copy
	}
	if len(value.Warnings) > 0 {
		active := make([]model.WeatherWarning, 0, len(value.Warnings))
		for _, warning := range value.Warnings {
			if warning.ExpiresAt.IsZero() || now.Before(warning.ExpiresAt) {
				active = append(active, warning)
			}
		}
		value.Warnings = active
	}
	if len(value.RainPoints) > 0 {
		value.RainSummary = rainSummaryAt(value.RainPoints, now)
		if value.RainSummary == "" && value.Components != nil {
			value.Components.Rain.Stale = true
		}
	}
	original := value.Forecasts
	hadForecast := value.TodayForecast != nil || len(original) > 0
	if value.TodayForecast != nil && !currentDaily(value.TodayForecast.StartAt, value.TodayForecast.EndAt, now) {
		value.TodayForecast = nil
	} else if value.TodayForecast != nil {
		copy := value.TodayForecast.Clone()
		value.TodayForecast = &copy
	}
	if len(original) > 0 {
		value.Forecasts = make([]model.WeatherForecast, 0, len(original))
		for _, forecast := range original {
			if currentDaily(forecast.StartAt, forecast.EndAt, now) {
				copy := forecast.Clone()
				value.TodayForecast = &copy
			}
			if forecast.StartAt.IsZero() && forecast.EndAt.IsZero() || futureDaily(forecast.StartAt, forecast.EndAt, now) {
				value.Forecasts = append(value.Forecasts, forecast.Clone())
			}
		}
	}
	if hadForecast && len(value.Forecasts) == 0 && value.TodayForecast == nil && value.Components != nil {
		value.Components.Forecast.Stale = true
	}
	if len(value.Hourly) > 0 {
		hours := make([]model.WeatherHour, 0, len(value.Hourly))
		for _, hour := range value.Hourly {
			if !hour.At.IsZero() && hour.At.Add(time.Hour).After(now) {
				hours = append(hours, hour)
			}
		}
		value.Hourly = hours
		if len(hours) == 0 && value.Components != nil && value.Components.Hourly != nil {
			value.Components.Hourly.Stale = true
		}
	}
	return value
}

// A short shower or an isolated noisy point is not enough for a countdown.
func stableRain(points []model.RainPoint) bool {
	if len(points) < minRainSamples {
		return false
	}
	var total float64
	for _, point := range points[:minRainSamples] {
		if point.Amount <= 0 {
			return false
		}
		total += point.Amount
	}
	return total >= minRainTotalMillimeters
}

// RainCountdown projects the time of the next supported transition. Do not
// extrapolate a stop beyond the forecast, or infer rain from an hourly chance.
func RainCountdown(w model.WeatherStatus, now time.Time) string {
	if w.Components == nil {
		return ""
	}
	r := w.Components.Rain
	if r.Stale || r.Error != "" || r.UpdatedAt.IsZero() || !r.ExpiresAt.After(now) {
		return ""
	}
	points := w.RainPoints
	for len(points) > 0 && !points[0].At.Add(5*time.Minute).After(now) {
		points = points[1:]
	}
	if len(points) == 0 || points[0].At.After(now.Add(5*time.Minute)) {
		return ""
	}
	for i, p := range points {
		if i > 0 && p.At.Sub(points[i-1].At) != 5*time.Minute {
			return ""
		}
		if p.Amount > 0 && p.Kind != "rain" {
			return ""
		}
	}
	for i, p := range points {
		if p.Amount <= 0 {
			continue
		}
		if p.At.After(now) {
			if !stableRain(points[i:]) {
				return ""
			}
			return "预计" + strconv.Itoa(int(math.Ceil(p.At.Sub(now).Minutes()))) + "分钟后开始下雨"
		}
		// Currently wet. Require three dry samples before suggesting an end.
		for j := i + 1; j+minRainSamples <= len(points); j++ {
			if points[j].Amount != 0 {
				continue
			}
			// A cached onset may now be in the past. Keep its evidence
			// through the final wet sample instead of losing the last ten minutes.
			wet := points[i:j]
			for k := len(w.RainPoints) - len(points) + i - 1; k >= 0 && len(wet) < minRainSamples; k-- {
				prev := w.RainPoints[k]
				if prev.Kind != "rain" || prev.Amount <= 0 || wet[0].At.Sub(prev.At) != 5*time.Minute {
					break
				}
				wet = w.RainPoints[k : len(w.RainPoints)-len(points)+j]
			}
			if !stableRain(wet) {
				return ""
			}
			for _, dry := range points[j : j+minRainSamples] {
				if dry.Amount != 0 {
					return ""
				}
			}
			return "预计" + strconv.Itoa(int(math.Ceil(points[j].At.Sub(now).Minutes()))) + "分钟后雨停"
		}
		return ""
	}
	return ""
}
