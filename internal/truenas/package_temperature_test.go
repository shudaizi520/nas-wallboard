package truenas

import (
	"context"
	"encoding/json"
	"testing"
	"testing/fstest"
)

func TestPackageTemperatureSelectsOnlyCoretempPackages(t *testing.T) {
	sensors := fstest.MapFS{
		"hwmon0/name":        {Data: []byte("acpitz\n")},
		"hwmon0/temp1_label": {Data: []byte("Package id 0\n")},
		"hwmon0/temp1_input": {Data: []byte("73000\n")},
		"hwmon4/name":        {Data: []byte("coretemp\n")},
		"hwmon4/temp1_label": {Data: []byte("Package id 0\n")},
		"hwmon4/temp1_input": {Data: []byte("28000\n")},
		"hwmon4/temp2_label": {Data: []byte("Core 0\n")},
		"hwmon4/temp2_input": {Data: []byte("41000\n")},
		"hwmon6/name":        {Data: []byte("coretemp\n")},
		"hwmon6/temp1_label": {Data: []byte("Package id 1\n")},
		"hwmon6/temp1_input": {Data: []byte("32500\n")},
	}
	if got := packageTemperature(sensors); got != 32.5 {
		t.Fatalf("hottest package = %v, want 32.5", got)
	}
	delete(sensors, "hwmon6/temp1_input")
	if got := packageTemperature(sensors); got != 28 {
		t.Fatalf("single readable package = %v, want 28", got)
	}
	for _, bad := range []string{"", "NaN", "34000 C", "-1000", "0", "999999"} {
		sensors["hwmon4/temp1_input"].Data = []byte(bad)
		if got := packageTemperature(sensors); got != 0 {
			t.Fatalf("invalid input %q gave %v", bad, got)
		}
	}
}

func TestPackageModeDoesNotSubstituteCoreOrAggregate(t *testing.T) {
	t.Setenv("WALLBOARD_CPU_TEMPERATURE_SOURCE", "package")
	rt := fixture(t, "realtime") // Includes a core at 47 and an aggregate at 56.
	caller := &fixtureCaller{responses: map[string][]json.RawMessage{
		"reporting.netdata_graphs":   {fixture(t, "reporting_graphs")},
		"system.info":                {fixture(t, "system")},
		"reporting.netdata_get_data": {rt, rt, rt},
	}}
	c := NewCollectors(caller, nil)
	if c.packageSensors == nil {
		t.Fatal("package mode not enabled")
	}
	sensors := fstest.MapFS{
		"hwmon4/name":        {Data: []byte("coretemp")},
		"hwmon4/temp1_label": {Data: []byte("Package id 0")},
		"hwmon4/temp1_input": {Data: []byte("30000")},
	}
	c.packageSensors = sensors
	for i, want := range []float64{30, 0, 28} {
		got, err := c.CollectRealtime(context.Background())
		if err != nil || got.CPUTemperatureSource != "package" || got.CPUTemperatureCelsius != want ||
			got.CPUPercent != 13.25 || got.NetworkRxBps != 750000 || got.MemoryUsedBytes != 26359738368 {
			t.Fatalf("sample %d: %+v, %v", i, got, err)
		}
		for _, g := range caller.params[len(caller.params)-1][0].([]any) {
			if g.(map[string]any)["name"] == "cputemp" {
				t.Fatal("package mode requested the unused Netdata graph")
			}
		}
		if i == 0 {
			delete(sensors, "hwmon4/temp1_input")
		} else {
			sensors["hwmon9/name"] = &fstest.MapFile{Data: []byte("coretemp")}
			sensors["hwmon9/temp1_label"] = &fstest.MapFile{Data: []byte("Package id 0")}
			sensors["hwmon9/temp1_input"] = &fstest.MapFile{Data: []byte("28000")}
		}
	}
}
