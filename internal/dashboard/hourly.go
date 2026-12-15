package dashboard

import (
	"sort"
	"strconv"
	"strings"
	"time"

	"example.com/nas-wallboard/internal/model"
)

// Select from cached samples only. Absolute labels make deliberately unequal
// intervals explicit; the screen never rotates or needs pointer interaction.
func addHourlyWeather(activity *Activity, module model.Module[model.WeatherStatus], now time.Time) {
	weather := module.Data
	if weather.Components == nil || weather.Components.Hourly == nil {
		return
	}
	appendDetail := func(detail string, pinned bool) {
		if detail == "" {
			return
		}
		if activity.Detail != "" {
			activity.Detail += "\n"
		}
		activity.Detail += detail
		appendWeatherReminder(activity, detail, pinned)
		if activity.DetailParts != nil {
			parts := append(DetailPartList(nil), (*activity.DetailParts)...)
			parts = append(parts, DetailPart{Text: "\n" + detail})
			activity.DetailParts = &parts
		}
	}
	if !weatherComponentAvailable(*weather.Components.Hourly) {
		appendDetail("小时预报暂不可用", true)
		return
	}
	hours := make([]model.WeatherHour, 0, len(weather.Hourly))
	for _, hour := range weather.Hourly {
		if hour.At.After(now) && !hour.At.After(now.Add(12*time.Hour)) && strings.TrimSpace(hour.Condition) != "" && !invalidTemperature(hour.Temperature) {
			hours = append(hours, hour)
		}
	}
	sort.SliceStable(hours, func(i, j int) bool { return hours[i].At.Before(hours[j].At) })
	if len(hours) == 0 {
		return
	}
	seen := map[int64]bool{}
	unique := hours[:0]
	for _, hour := range hours {
		if !seen[hour.At.Unix()] {
			unique = append(unique, hour)
			seen[hour.At.Unix()] = true
		}
	}
	hours = unique
	list := WeatherHourList{}
	selected := map[int]bool{}
	pick := func(index int) {
		if index >= 0 && index < len(hours) && len(selected) < 6 {
			selected[index] = true
		}
	}
	// Always show what happens next, even if later risks fill the strip.
	pick(0)
	event := -1
	windEvent := -1
	for i, hour := range hours {
		if windEvent < 0 && hourlyWind(hour) {
			windEvent = i
		}
		if kind := hourlyEvent(hour); event < 0 && kind != "" && kind != "强风" {
			event = i
		}
	}
	if event < 0 {
		event = windEvent
	}
	appendEvent := func(start, end int, kind string) {
		label := hourLabel(hours[start].At, now)
		if end > start {
			until := hourLabel(hours[end].At, now)
			if sameLocalDate(hours[start].At, hours[end].At) {
				until = strings.TrimPrefix(until, "次日")
			}
			label = strings.TrimSuffix(label, "时") + "–" + until
		}
		suffix := "可能有" + kind
		appendDetail(label+suffix, false)
	}
	if event >= 0 {
		pick(event)
		pick(windEvent)
		// Reserve space for later escalation before filling ordinary rain context.
		risks := []int{}
		for i, hour := range hours {
			if hourlyProtectionRank(hour) >= 2 && (i == 0 || hourlyWeatherClass(hours[i-1]) != hourlyWeatherClass(hour)) {
				risks = append(risks, i)
			}
		}
		sort.SliceStable(risks, func(i, j int) bool {
			return hourlyProtectionRank(hours[risks[i]]) > hourlyProtectionRank(hours[risks[j]])
		})
		for _, i := range risks {
			pick(i)
		}
	}
	// Reserve each distinct rain/snow onset before adding nearby context.
	eventEnd := event
	for start := 0; start < len(hours); start++ {
		kind := hourlyEvent(hours[start])
		if kind == "" || (kind == "强风" && start != event) {
			continue
		}
		end := start
		for end+1 < len(hours) && hours[end+1].At.Sub(hours[end].At) == time.Hour && hourlyEvent(hours[end+1]) == kind {
			end++
		}
		if start == event {
			eventEnd = end
		}
		pick(start)
		if kind != "雨" || !minuteRainCovers(weather, hours[start:end+1], now) {
			appendEvent(start, end, kind)
		}
		start = end
	}
	if windEvent >= 0 && hourlyEvent(hours[event]) != "强风" {
		appendDetail(hourLabel(hours[windEvent].At, now)+"可能有强风", false)
	}
	if event >= 0 {
		pick(eventEnd)
		pick(event - 1)
		pick(event + 1)
	}
	for _, pair := range hourlyTurningPairs(hours) {
		needed := 0
		for _, index := range pair {
			if !selected[index] {
				needed++
			}
		}
		// Retain both sides of a turn, or leave room for a quiet anchor. Never
		// replace higher-priority rain/snow/wind with half an ordinary pair.
		if len(selected)+needed <= 6 {
			pick(pair[0])
			pick(pair[1])
		}
	}
	// Keep the far end in view when space permits, then spread quiet hours.
	pick(len(hours) - 1)
	for _, offset := range []int{2, 4, 6, 9} {
		target := now.Truncate(time.Hour).Add(time.Duration(offset) * time.Hour)
		for i, hour := range hours {
			if !hour.At.Before(target) {
				pick(i)
				break
			}
		}
	}
	for i := range hours {
		pick(i)
	}
	indexes := make([]int, 0, len(selected))
	for index := range selected {
		indexes = append(indexes, index)
	}
	sort.Ints(indexes)
	for _, i := range indexes {
		hour := hours[i]
		icon, condition := hourlyPresentation(hour)
		phase := weatherLightAt(hour.ConditionCode, weather, hour.At)
		list = append(list, WeatherHour{
			At: hour.At.Format(time.RFC3339), Label: hourLabel(hour.At, now), Icon: lightIcon(icon, phase),
			LightPhase: phase, Condition: condition, Temperature: weatherTemperature(hour.Temperature, weather.Units),
			Rain: forecastProbabilityBadge(hour.PrecipitationProbability, hour.PrecipitationMissing),
		})
	}
	if len(list) > 0 {
		activity.ForecastHours = &list
	}
}

// A shower now does not explain a separate rainy hour later. Only collapse
// an ordinary rain band if the minute forecast has rain in each of its hours.
func minuteRainCovers(weather model.WeatherStatus, band []model.WeatherHour, now time.Time) bool {
	if !weatherComponentAvailable(weather.Components.Rain) || band[len(band)-1].At.After(now.Add(2*time.Hour)) {
		return false
	}
	switch compactRainSummary(weather.RainSummary) {
	case "", "未来2小时无明显降雨", "暂未见明显降雨":
		return false
	}
	for _, hour := range band {
		if hourlyProtectionRank(hour) >= 2 {
			return false
		}
		// Older snapshots contain just the two-hour summary.
		if len(weather.RainPoints) == 0 {
			continue
		}
		found := false
		for _, point := range weather.RainPoints {
			if point.Amount > 0 && !point.At.Before(hour.At) && point.At.Before(hour.At.Add(time.Hour)) {
				found = true
				break
			}
		}
		if !found {
			return false
		}
	}
	return true
}

func sameLocalDate(first, second time.Time) bool {
	second = second.In(first.Location())
	return first.Year() == second.Year() && first.YearDay() == second.YearDay()
}

func hourLabel(at, now time.Time) string {
	prefix := ""
	if !sameLocalDate(at, now) {
		prefix = "次日"
	}
	return prefix + strconv.Itoa(at.Hour()) + "时"
}

func hourlyEvent(hour model.WeatherHour) string {
	period := hourlyForecastPeriod(hour)
	if kind := period.class().precipitation(); kind != "" {
		return kind
	}
	// A small predicted amount must not override a known low probability.
	// Use amount alone only when the source omitted probability altogether.
	likely := !period.probabilityMissing && period.probability >= .30 && period.probability <= 1
	if likely || (period.probabilityMissing && period.amount != nil) {
		switch hour.PrecipitationType {
		case "snow":
			return "雪"
		case "ice":
			return "冰粒或冻雨"
		case "mixed":
			return "混合降水"
		default:
			return "雨"
		}
	}
	if hourlyWind(hour) {
		return "强风"
	}
	return ""
}

// Artwork follows the source code. Independent precipitation guidance can
// supplement a dry source description without inventing a different icon.
func hourlyPresentation(hour model.WeatherHour) (string, string) {
	class, condition := hourlyForecastPeriod(hour).presentation()
	if kind := hourlyEvent(hour); class.precipitation() == "" && kind != "" && kind != "强风" {
		condition += " · 可能有" + kind
	}
	return string(class), condition
}

func hourlyWind(hour model.WeatherHour) bool {
	return hour.WindScale >= 6 && hour.WindScale <= 17 || !invalidNumber(hour.WindGustMetersPerSecond) && hour.WindGustMetersPerSecond >= 17.2
}
