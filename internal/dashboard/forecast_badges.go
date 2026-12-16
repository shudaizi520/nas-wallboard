package dashboard

// Filter the raw probability before formatting, uniformly for every phenomenon.
// This is only display-noise filtering: never rewrite the source, weather class,
// precipitation amount, reminders or official warnings based on this threshold.
func forecastProbabilityBadge(probability float64, missing bool) string {
	if missing || invalidNumber(probability) || probability <= .20 || probability > 1 {
		return ""
	}
	return forecastProbability(probability, false)
}

// Preserve the daytime sky for an ordinary rainy night. Only show the
// overnight probability when that period has its own explicit rain signal.
func overnightBadge(day, night forecastPeriod) string {
	if day.class().precipitation() != "" || night.class() != weatherRain || night.condition == "" ||
		night.probability < .30 || (!day.probabilityMissing && day.probability >= night.probability) {
		return ""
	}
	return forecastProbabilityBadge(night.probability, night.probabilityMissing)
}
