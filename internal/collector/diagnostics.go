package collector

import (
	"context"
	"errors"
	"net"
	"time"
)

// Diagnostic contains only fixed source identifiers and safe error categories.
// Never serialize raw provider errors, URLs or response bodies.
type Diagnostic struct {
	Name        string    `json:"name"`
	Interval    int64     `json:"interval_seconds"`
	LastSuccess time.Time `json:"last_success"`
	Attempted   time.Time `json:"attempted_at"`
	DurationMS  int64     `json:"duration_ms"`
	Failures    int       `json:"failures"`
	Reason      string    `json:"reason,omitempty"`
}

func (d *Diagnostic) Record(at time.Time, duration time.Duration, err error) {
	if errors.Is(err, ErrSkipped) {
		return
	}
	d.Attempted, d.DurationMS = at, duration.Milliseconds()
	if err == nil {
		d.LastSuccess, d.Failures, d.Reason = at, 0, ""
		return
	}
	d.Failures++
	var n net.Error
	switch {
	case errors.Is(err, context.DeadlineExceeded) || errors.As(err, &n) && n.Timeout():
		d.Reason = "请求超时"
	case errors.Is(err, context.Canceled):
		d.Reason = "请求取消"
	case n != nil:
		d.Reason = "连接失败"
	default:
		d.Reason = "采集失败"
	}
}

func (r *Runner) Diagnostics() []Diagnostic {
	r.mu.RLock()
	defer r.mu.RUnlock()
	rows := make([]Diagnostic, 0, len(r.jobs))
	for _, job := range r.jobs {
		if job.Sources != nil {
			rows = append(rows, job.Sources()...)
			continue
		}
		d := r.results[job.Name]
		d.Name = job.Name
		d.Interval = int64(max(job.Every, job.MinimumEvery) / time.Second)
		rows = append(rows, d)
	}
	return rows
}
