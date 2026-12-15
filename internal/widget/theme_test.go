package widget

import (
	"errors"
	"testing"

	"example.com/nas-wallboard/internal/config"
	"example.com/nas-wallboard/internal/persist"
)

func TestDesktopThemeSurvivesRestoreAndOverridesDefault(t *testing.T) {
	root := t.TempDir()
	store, err := persist.Open(root)
	if err != nil {
		t.Fatal(err)
	}
	registry, err := BuiltInRegistry()
	if err != nil {
		t.Fatal(err)
	}
	service := NewService(registry, store)
	t.Setenv("WALLBOARD_DEFAULT_THEME", "free")
	original := service.Layout()
	if original.Theme != "free" {
		t.Fatal("missing installation default")
	}
	next := original
	next.Theme = "invalid"
	if err := service.Update(next); err == nil {
		t.Fatal("accepted unsupported theme")
	}
	next.Theme = "tiles"
	if err := service.Update(next); err != nil {
		t.Fatal(err)
	}
	if err := service.Update(original); !errors.Is(err, ErrLayoutConflict) {
		t.Fatal("stale change overwrote theme")
	}
	reopened, err := persist.Open(root)
	if err != nil {
		t.Fatal(err)
	}
	cfg, err := service.ValidateRestored(reopened)
	if err != nil || cfg.Theme != "tiles" {
		t.Fatalf("restore theme %q: %v", cfg.Theme, err)
	}
	next = service.Layout()
	next.Theme = "classic"
	if err := service.Update(next); err != nil {
		t.Fatal(err)
	}
	cfg, err = service.DashboardConfig(config.DashboardConfig{})
	if err != nil || cfg.Theme != "classic" {
		t.Fatalf("explicit classic %q: %v", cfg.Theme, err)
	}
}
