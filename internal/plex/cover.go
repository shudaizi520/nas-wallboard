package plex

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"image"
	"image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"sync"
	"time"
)

// A client belongs to one configured Plex server. Never request a URL supplied
// by a player or a dashboard visitor. Only accept Plex library artwork paths.
var thumbPath = regexp.MustCompile(`^/library/metadata/[0-9]+/thumb(/[0-9]+)?$`)

type cover struct {
	id, jpeg string
	expires  time.Time
}

type coverCache struct {
	sync.Mutex
	entries map[string]cover
}

func (c *Client) artwork(ctx context.Context, path string) cover {
	if !thumbPath.MatchString(path) || len(path) > 128 {
		return cover{}
	}
	c.covers.Lock()
	defer c.covers.Unlock()
	now := time.Now()
	if cached, ok := c.covers.entries[path]; ok && now.Before(cached.expires) {
		return cached
	}
	if ctx.Err() != nil {
		return cover{}
	}
	if c.covers.entries == nil {
		c.covers.entries = make(map[string]cover)
	}
	if len(c.covers.entries) >= 16 {
		oldest := ""
		for key, entry := range c.covers.entries {
			if oldest == "" || entry.expires.Before(c.covers.entries[oldest].expires) {
				oldest = key
			}
		}
		delete(c.covers.entries, oldest)
	}
	entry := cover{expires: now.Add(time.Minute)}
	if data := c.thumbnail(ctx, path); len(data) > 0 {
		digest := sha256.Sum256(data)
		entry = cover{id: hex.EncodeToString(digest[:]), jpeg: string(data), expires: now.Add(6 * time.Hour)}
	}
	c.covers.entries[path] = entry
	return entry
}

func (c *Client) thumbnail(ctx context.Context, path string) []byte {
	endpoint := c.resolve("photo/:/transcode")
	endpoint.RawQuery = url.Values{"url": {path}, "width": {"144"}, "height": {"144"}, "minSize": {"0"}, "upscale": {"0"}}.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint.String(), nil)
	if err != nil {
		return nil
	}
	req.Header.Set("X-Plex-Token", c.token)
	req.Header.Set("Accept", "image/jpeg, image/png")
	resp, err := c.http.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil
	}
	const limit = 128 << 10
	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || len(body) > limit {
		return nil
	}
	size, _, err := image.DecodeConfig(bytes.NewReader(body))
	if err != nil || size.Width < 1 || size.Height < 1 || size.Width > 384 || size.Height > 384 {
		return nil
	}
	img, _, err := image.Decode(bytes.NewReader(body))
	if err != nil {
		return nil
	}
	var b bytes.Buffer
	if jpeg.Encode(&b, img, &jpeg.Options{Quality: 86}) != nil {
		return nil
	}
	return b.Bytes()
}
