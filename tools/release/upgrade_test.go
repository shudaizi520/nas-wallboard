package main

import (
	"strings"
	"testing"
)

func TestUpgradeKeepsSettingsAndRejectsUnknownMounts(t *testing.T) {
	old := "ghcr.io/test/wallboard@sha256:" + strings.Repeat("a", 64)
	opts := Options{Repository: "test/wallboard", Digest: "sha256:" + strings.Repeat("b", 64), Version: "v1.0.34"}
	input := `{"services":{"volume-init":{"image":"` + old + `"},"wallboard":{"image":"` + old + `","volumes":["/mnt/test/data:/data","/mnt/test/releases/wallboard-sixdays-123456789abc:/app/wallboard:ro"],"ports":["18082:8080"],"environment":{"WALLBOARD_VERSION":"v1.0.33+sixdays.1","WALLBOARD_DEFAULT_NETWORK_INTERFACE":"br0"}}}}`
	out, err := Upgrade([]byte(input), opts)
	if err != nil {
		t.Fatal(err)
	}
	s := string(out)
	if strings.Count(s, opts.Digest) != 2 || strings.Contains(s, "sixdays") || !strings.Contains(s, "br0") || !strings.Contains(s, "18082:8080") || !strings.Contains(s, "/mnt/test/data:/data") || !strings.Contains(s, opts.Version) {
		t.Fatal("incorrect volume or image transition")
	}
	for _, change := range [][2]string{{"wallboard-sixdays", "unknown"}, {":ro", ":rw"}, {":/data", ":/other"}, {"ghcr.io", "another.invalid"}} {
		if _, err := Upgrade([]byte(strings.Replace(input, change[0], change[1], 1)), opts); err == nil {
			t.Fatalf("accepted %s", change[1])
		}
	}
}

func TestGlassPatchName(t *testing.T) {
	if !patchName.MatchString("wallboard-glass-123456789abc") || patchName.MatchString("wallboard-glass-latest") {
		t.Fatal("only content-addressed glass patches should be recognized")
	}
}
