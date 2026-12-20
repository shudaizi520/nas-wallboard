package state

import (
	"math"
	"time"
)

// Count time between successful collector readings, never dashboard refreshes.
type heatHistory struct {
	last, warm, hot time.Time
	tone            string
}

func (h *heatHistory) sample(now time.Time, interval time.Duration, value, warning, critical float64) string {
	if value <= 0 || math.IsNaN(value) || math.IsInf(value, 0) {
		*h = heatHistory{}
		return ""
	}
	if interval <= 0 {
		interval = time.Minute
	}
	if now.Before(h.last) || now.Sub(h.last) > 2*interval {
		*h = heatHistory{}
	}
	h.last = now
	sustained := func(start *time.Time, threshold float64, active bool) bool {
		// Only an already displayed alert gets the 3-degree recovery margin.
		if active {
			threshold -= 3
		}
		if value < threshold {
			*start = time.Time{}
			return false
		}
		if start.IsZero() {
			*start = now
		}
		return now.Sub(*start) >= 2*time.Minute
	}
	warm := sustained(&h.warm, warning, h.tone != "")
	hot := sustained(&h.hot, critical, h.tone == "bad")
	h.tone = ""
	if hot {
		h.tone = "bad"
	} else if warm {
		h.tone = "warn"
	}
	return h.tone
}
