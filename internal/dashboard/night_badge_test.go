package dashboard

import "testing"

func TestDayAndNightBadges(t *testing.T) {
	for _, tc := range []struct {
		name, dayCode, nightCode string
		day, night               float64
		want                     string
		afterDark                bool
	}{
		{"overnight drizzle", "104", "305", .18, .33, "33%", true},
		{"below overnight threshold", "104", "305", .18, .29, "", false},
		{"keep daytime rain", "305", "305", .90, .93, "90%", false},
		{"keep daytime storm", "302", "305", .31, .81, "31%", false},
		{"clear with probability", "102", "150", .67, .60, "67%", false},
		{"exclude 20 percent", "100", "150", .20, .01, "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a := forecastPeriod{code: tc.dayCode, probability: tc.day}
			b := forecastPeriod{code: tc.nightCode, condition: "夜间预报", probability: tc.night}
			v := forecastProbabilityBadge(a.probability, false)
			overnight := overnightBadge(a, b)
			n := overnight != ""
			if n {
				v = overnight
			}
			if v != tc.want || n != tc.afterDark {
				t.Fatalf("got %q night=%v", v, n)
			}
		})
	}
}
