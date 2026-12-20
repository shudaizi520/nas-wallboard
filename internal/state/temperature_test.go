package state

import (
	"errors"
	"example.com/nas-wallboard/internal/model"
	"testing"
	"time"
)

func TestTemperatureFollowsSamplesAndDiskIdentity(t *testing.T) {
	now := time.Now()
	s := New("test", StaleAfter{Disks: time.Minute, Realtime: 5 * time.Second}, func() time.Time { return now })
	read := func(cpu, disk float64, first, second string) {
		t.Helper()
		s.SetRealtime(model.RealtimeStatus{CPUTemperatureCelsius: cpu}, nil)
		s.SetDisks([]model.DiskStatus{{Name: "a", Temperature: disk}, {Name: "b", Temperature: 26}}, nil)
		snap := s.Snapshot()
		if snap.Realtime.Data.TemperatureTone != first || snap.Disks.Data[0].TemperatureTone != second || snap.Disks.Data[1].TemperatureTone != "" {
			t.Fatalf("cpu=%q disk=%q", snap.Realtime.Data.TemperatureTone, snap.Disks.Data[0].TemperatureTone)
		}
		now = now.Add(5 * time.Second)
	}
	read(95, 52, "", "")
	read(33, 25, "", "")
	for i := 0; i < 24; i++ {
		read(75, 45, "", "")
	}
	read(75, 45, "warn", "warn")
	for i := 0; i < 24; i++ {
		read(85, 50, "warn", "warn")
	}
	read(85, 50, "bad", "bad")
	read(84, 49, "bad", "bad")
	read(79, 46, "warn", "warn")
	read(70, 41, "", "")
	s.SetRealtime(model.RealtimeStatus{}, errors.New("offline"))
	s.SetDisks(nil, errors.New("offline"))
	read(85, 51, "", "")
	now = now.Add(5 * time.Minute)
	read(85, 51, "", "")
}
