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
	t.Setenv("WALLBOARD_DEFAULT_THEME", "")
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
	if err := service.Update(next); err == nil {
		t.Fatal("accepted retired theme")
	}
	if service.Layout().Theme != "tiles" {
		t.Fatal("invalid update changed the saved theme")
	}

	// Simulate a backup created before the classic layout was retired.
	t.Setenv("WALLBOARD_DEFAULT_THEME", "tiles")
	if err := store.Update(func(state *persist.State) error {
		state.Server.Theme = "classic"
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if service.Layout().Theme != "free" {
		t.Fatal("old selection must resolve to free")
	}
	cfg, err = service.ValidateRestored(store)
	if err != nil || cfg.Theme != "free" {
		t.Fatalf("legacy restore %q: %v", cfg.Theme, err)
	}
	next = service.Layout()
	next.Theme = "free"
	if err := service.Update(next); err != nil {
		t.Fatal(err)
	}
	cfg, err = service.DashboardConfig(config.DashboardConfig{})
	if err != nil || cfg.Theme != "free" {
		t.Fatalf("explicit free %q: %v", cfg.Theme, err)
	}
}
