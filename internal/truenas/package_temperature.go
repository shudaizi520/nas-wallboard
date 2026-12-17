package truenas

import (
	"io/fs"
	"path"
	"strconv"
	"strings"
)

// hwmon numbers can change after a reboot or driver reload. Match the driver
// and package label on each poll. As elsewhere in RealtimeStatus, zero means
// that no usable sensor was found.
func packageTemperature(sensors fs.FS) float64 {
	var hottest int64
	names, _ := fs.Glob(sensors, "hwmon*/name")
	for _, name := range names {
		driver, err := fs.ReadFile(sensors, name)
		if err != nil || strings.TrimSpace(string(driver)) != "coretemp" {
			continue
		}
		labels, _ := fs.Glob(sensors, path.Dir(name)+"/temp*_label")
		for _, label := range labels {
			raw, err := fs.ReadFile(sensors, label)
			id, ok := strings.CutPrefix(strings.TrimSpace(string(raw)), "Package id ")
			if err != nil || !ok {
				continue
			}
			if _, err := strconv.ParseUint(id, 10, 32); err != nil {
				continue
			}
			input, err := fs.ReadFile(sensors, strings.TrimSuffix(label, "_label")+"_input")
			if err != nil {
				continue
			}
			milliC, err := strconv.ParseInt(strings.TrimSpace(string(input)), 10, 64)
			if err == nil && milliC > hottest && milliC <= 150_000 {
				hottest = milliC
			}
		}
	}
	return float64(hottest) / 1000
}
