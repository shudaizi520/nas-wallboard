package collector

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestHealthTracksFailedRequestsAndLastSuccessfulCollection(t *testing.T) {
	r := NewRunner([]Job{{Name: "test", Every: time.Minute, Timeout: time.Second}})
	if good, _, stamp := r.CollectionHealth(); good || !stamp.IsZero() {
		t.Fatal("uncollected job reported healthy")
	}
	r.recordResult("test", nil, 12*time.Millisecond)
	good, _, stamp := r.CollectionHealth()
	if !good || stamp.IsZero() {
		t.Fatal("successful collection not recorded")
	}
	r.recordResult("test", ErrSkipped, 12*time.Millisecond)
	if _, _, got := r.CollectionHealth(); !got.Equal(stamp) {
		t.Fatal("cached poll changed collection time")
	}
	r.recordResult("test", errors.New("private upstream token"), 12*time.Millisecond)
	if good, message, got := r.CollectionHealth(); good || message != "采集失败" || !got.Equal(stamp) {
		t.Fatal("failure lost or success timestamp replaced")
	}
	r.recordResult("test", context.DeadlineExceeded, 12*time.Millisecond)
	if good, _, _ := r.CollectionHealth(); good {
		t.Fatal("timeout reported healthy")
	}
}

func TestDiagnosticsExcludeCacheAndSensitiveErrors(t *testing.T) {
	r := NewRunner([]Job{{Name: "power", Every: 15 * time.Second}})
	r.recordResult("power", nil, 34*time.Millisecond)
	first := r.Diagnostics()[0]
	r.recordResult("power", ErrSkipped, 0)
	if r.Diagnostics()[0] != first || first.Interval != 15 || first.DurationMS != 34 {
		t.Fatal("cached measurement replaced a request")
	}
	r.recordResult("power", errors.New("private provider message"), time.Millisecond)
	if d := r.Diagnostics()[0]; d.Reason != "采集失败" || d.Failures != 1 || d.LastSuccess != first.LastSuccess {
		t.Fatalf("%+v", d)
	}
	r.recordResult("power", context.DeadlineExceeded, time.Second)
	if d := r.Diagnostics()[0]; d.Reason != "请求超时" || d.Failures != 2 {
		t.Fatalf("%+v", d)
	}
	r.recordResult("power", nil, time.Millisecond)
	if d := r.Diagnostics()[0]; d.Reason != "" || d.Failures != 0 {
		t.Fatalf("%+v", d)
	}
}
