package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"path"
	"regexp"
	"strings"
)

var patchName = regexp.MustCompile(`^wallboard-(sixdays|dial|glass)-[a-f0-9]{12}$`)

// Upgrade builds an offline proposal from TrueNAS app.config JSON. All
// deployment decisions, backups and lifecycle operations stay with the caller.
func Upgrade(data []byte, options Options) ([]byte, error) {
	if err := options.validate(); err != nil {
		return nil, err
	}
	var config map[string]any
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	if !json.Valid(data) || decoder.Decode(&config) != nil {
		return nil, errors.New("expected TrueNAS app.config JSON")
	}
	services, _ := config["services"].(map[string]any)
	board, _ := services["wallboard"].(map[string]any)
	init, _ := services["volume-init"].(map[string]any)
	env, _ := board["environment"].(map[string]any)
	volumes, _ := board["volumes"].([]any)
	base := "ghcr.io/" + strings.ToLower(options.Repository) + "@"
	current, _ := board["image"].(string)
	if env == nil || !strings.HasPrefix(current, base) || !digestPattern.MatchString(strings.TrimPrefix(current, base)) || init["image"] != current {
		return nil, errors.New("expected matching pinned wallboard images and environment")
	}
	var kept []any
	hasData := false
	for _, v := range volumes {
		m, ok := v.(string)
		if !ok {
			return nil, errors.New("review nonstandard mount manually")
		}
		parts := strings.Split(m, ":")
		if len(parts) < 2 || len(parts) > 3 {
			return nil, errors.New("invalid mount")
		}
		switch path.Clean(parts[1]) {
		case "/app", "/app/wallboard", "/":
			if len(parts) != 3 || parts[1] != "/app/wallboard" || parts[2] != "ro" ||
				!strings.HasSuffix(path.Dir(parts[0]), "/releases") || !patchName.MatchString(path.Base(parts[0])) {
				return nil, errors.New("unrecognized program mount, manual review required")
			}
			continue
		case "/data":
			hasData = true
		}
		kept = append(kept, v)
	}
	if !hasData {
		return nil, errors.New("persistent data mount is missing")
	}
	board["volumes"] = kept
	board["image"], init["image"] = base+options.Digest, base+options.Digest
	env["WALLBOARD_VERSION"] = options.Version
	return json.MarshalIndent(config, "", "  ")
}
