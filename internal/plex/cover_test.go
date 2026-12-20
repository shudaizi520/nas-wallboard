package plex

import (
	"context"
	"example.com/nas-wallboard/internal/config"
	"image"
	"image/jpeg"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
)

func TestArtworkCacheAndIsolation(t *testing.T) {
	var requests atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Plex-Token") != "example" {
			t.Error("missing header")
		}
		switch r.URL.Path {
		case "/status/sessions":
			w.Write([]byte(`{"MediaContainer":{"Metadata":[
   {"type":"track","title":"Song","parentThumb":"/library/metadata/1/thumb/456","grandparentTitle":"Artist","duration":120000,"viewOffset":1200,"Player":{"state":"playing"}},
   {"type":"movie","title":"Movie","thumb":"https://other.invalid/a","Player":{"state":"paused"}},
   {"type":"episode","title":"Episode","thumb":"/library/metadata/3/thumb","Player":{"state":"playing"}}]}}`))
		case "/photo/:/transcode":
			requests.Add(1)
			switch r.URL.Query().Get("url") {
			case "/library/metadata/1/thumb/456":
				jpeg.Encode(w, image.NewGray(image.Rect(0, 0, 12, 12)), nil)
			case "/library/metadata/3/thumb":
				w.Write([]byte("not an image"))
			default:
				t.Error("unexpected artwork")
			}
		default:
			t.Error("unexpected path")
		}
	}))
	defer srv.Close()
	c, err := New(config.PlexConfig{URL: srv.URL, Token: "example"}, srv.Client())
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		result, err := c.Current(context.Background())
		if err != nil || len(result.Sessions) != 3 {
			t.Fatalf("sessions %v", err)
		}
		s := result.Sessions
		if len(s[0].CoverID) != 64 || s[0].CoverJPEG == "" || s[0].Creator != "Artist" || s[0].DurationMillis != 120000 || s[0].Kind != "music" || !s[0].Playing || s[1].Kind != "video" || !s[1].Paused || s[1].CoverID != "" || s[2].CoverID != "" {
			t.Fatal("playback or fallback")
		}
	}
	if requests.Load() != 2 {
		t.Fatal(requests.Load())
	}
}
