package state

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"example.com/nas-wallboard/internal/model"
	"example.com/nas-wallboard/internal/weather"
)

type StaleAfter struct {
	Realtime    time.Duration
	Apps        time.Duration
	Alerts      time.Duration
	System      time.Duration
	Pools       time.Duration
	Disks       time.Duration
	Weather     time.Duration
	Home        time.Duration
	HomePower   time.Duration
	Downloads   time.Duration
	Plex        time.Duration
	Jellyfin    time.Duration
	Monitors    time.Duration
	DiskHealth  time.Duration
	Memory      time.Duration
	Replication time.Duration
}

type Store struct {
	cpuHeat    heatHistory
	diskHeat   map[string]heatHistory
	mu         sync.RWMutex
	version    string
	staleAfter StaleAfter
	now        func() time.Time
	connected  bool

	system            model.Module[model.SystemStatus]
	realtime          model.Module[model.RealtimeStatus]
	pools             model.Module[[]model.PoolStatus]
	disks             model.Module[[]model.DiskStatus]
	apps              model.Module[[]model.AppStatus]
	alerts            model.Module[[]model.AlertStatus]
	weather           model.Module[model.WeatherStatus]
	home              model.Module[model.FanStatus]
	homePower         model.Module[model.PowerStatus]
	downloads         model.Module[model.DownloadStatus]
	plex              model.Module[model.MediaStatus]
	jellyfin          model.Module[model.MediaStatus]
	monitors          model.Module[model.MonitorStatus]
	diskHealth        model.Module[[]model.DiskHealthStatus]
	trueNASDiskHealth model.Module[[]model.DiskHealthStatus]
	memory            model.Module[model.MemoryStatus]
	replication       model.Module[model.ReplicationStatus]
}

func New(version string, staleAfter StaleAfter, now func() time.Time) *Store {
	if now == nil {
		now = time.Now
	}
	return &Store{version: version, staleAfter: staleAfter, now: now}
}

func (s *Store) Connected(connected bool) {
	s.mu.Lock()
	s.connected = connected
	s.mu.Unlock()
}

func (s *Store) Reset() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.cpuHeat = heatHistory{}
	s.diskHeat = nil
	s.connected = false
	s.system = model.Module[model.SystemStatus]{}
	s.realtime = model.Module[model.RealtimeStatus]{}
	s.pools = model.Module[[]model.PoolStatus]{}
	s.disks = model.Module[[]model.DiskStatus]{}
	s.apps = model.Module[[]model.AppStatus]{}
	s.alerts = model.Module[[]model.AlertStatus]{}
	s.weather = model.Module[model.WeatherStatus]{}
	s.home = model.Module[model.FanStatus]{}
	s.homePower = model.Module[model.PowerStatus]{}
	s.downloads = model.Module[model.DownloadStatus]{}
	s.plex = model.Module[model.MediaStatus]{}
	s.jellyfin = model.Module[model.MediaStatus]{}
	s.monitors = model.Module[model.MonitorStatus]{}
	s.diskHealth = model.Module[[]model.DiskHealthStatus]{}
	s.trueNASDiskHealth = model.Module[[]model.DiskHealthStatus]{}
	s.memory = model.Module[model.MemoryStatus]{}
	s.replication = model.Module[model.ReplicationStatus]{}
}

func (s *Store) Ready() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.connected && !s.system.UpdatedAt.IsZero() && !s.realtime.UpdatedAt.IsZero() && !s.pools.UpdatedAt.IsZero()
}

func (s *Store) SetSystem(value model.SystemStatus, err error) {
	s.SetSystemAt(value, err, s.now())
}

func (s *Store) SetSystemAt(value model.SystemStatus, err error, readAt time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	setModule(&s.system, value, err, readAt)
}

func (s *Store) SetRealtime(value model.RealtimeStatus, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	value.NetworkInterfaces = append([]model.NetworkInterfaceStatus(nil), value.NetworkInterfaces...)
	now := s.now()
	if err != nil || value.CPUTemperatureSource != s.realtime.Data.CPUTemperatureSource {
		s.cpuHeat = heatHistory{}
	}
	if err == nil {
		value.TemperatureTone = s.cpuHeat.sample(now, s.staleAfter.Realtime, value.CPUTemperatureCelsius, 75, 85)
	}
	setModule(&s.realtime, value, err, now)
}

func (s *Store) SetPools(value []model.PoolStatus, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err == nil {
		value = append([]model.PoolStatus(nil), value...)
	}
	setModule(&s.pools, value, err, s.now())
}

func (s *Store) SetDisks(value []model.DiskStatus, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	next := make(map[string]heatHistory, len(value))
	if err == nil {
		value = append([]model.DiskStatus(nil), value...)
		for i, disk := range value {
			key := disk.ID + "\x00" + disk.Name + "\x00" + disk.Serial
			h := s.diskHeat[key]
			value[i].TemperatureTone = h.sample(now, s.staleAfter.Disks, disk.Temperature, 45, 50)
			next[key] = h
		}
	}
	s.diskHeat = next
	setModule(&s.disks, value, err, now)
}

func (s *Store) SetApps(value []model.AppStatus, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err == nil {
		value = append([]model.AppStatus(nil), value...)
	}
	setModule(&s.apps, value, err, s.now())
}

func (s *Store) SetAlerts(value []model.AlertStatus, err error) {
	s.SetAlertsAt(value, err, s.now())
}

func (s *Store) SetAlertsAt(value []model.AlertStatus, err error, readAt time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err == nil {
		value = append([]model.AlertStatus(nil), value...)
	}
	setModule(&s.alerts, value, err, readAt)
}

func (s *Store) SetWeather(value model.WeatherStatus, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if value.Enabled && value.Components != nil {
		s.weather.Data = cloneWeatherStatus(value)
		latest := time.Time{}
		for _, source := range []model.WeatherComponent{value.Components.Current, value.Components.Rain, value.Components.Alerts, value.Components.Forecast} {
			if source.UpdatedAt.After(latest) {
				latest = source.UpdatedAt
			}
		}
		if value.Components.Hourly != nil && value.Components.Hourly.UpdatedAt.After(latest) {
			latest = value.Components.Hourly.UpdatedAt
		}
		s.weather.UpdatedAt = latest
		s.weather.Error = ""
		if err != nil {
			s.weather.Error = publicErrorCode(err)
		}
		s.weather.Partial = err != nil && !latest.IsZero()
		return
	}
	if err == nil {
		value = cloneWeatherStatus(value)
	}
	setModule(&s.weather, value, err, s.now())
}

func (s *Store) SetHome(value model.FanStatus, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	value.UnavailableSince = time.Time{}
	if err == nil && value.Enabled && !value.Available && value.State == "unavailable" {
		previous := s.home.Data
		value.UnavailableSince = now
		if previous.Name == value.Name && !previous.UnavailableSince.IsZero() && s.home.Error == "" &&
			!now.Before(s.home.UpdatedAt) && !stale(now, s.home.UpdatedAt, s.staleAfter.Home) {
			value.UnavailableSince = previous.UnavailableSince
		}
	}
	setModule(&s.home, cloneFanStatus(value), err, now)
}

func (s *Store) SetHomePower(value model.PowerStatus, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	setModule(&s.homePower, value, err, s.now())
}

func (s *Store) SetDownloads(value model.DownloadStatus, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err == nil {
		value = cloneDownloadStatus(value)
	}
	setModule(&s.downloads, value, err, s.now())
}

func (s *Store) SetPlex(value model.MediaStatus, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err == nil {
		value = cloneMediaStatus(value)
	}
	setModule(&s.plex, value, err, s.now())
}

func (s *Store) SetJellyfin(value model.MediaStatus, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err == nil {
		value = cloneMediaStatus(value)
	}
	setModule(&s.jellyfin, value, err, s.now())
}

func (s *Store) SetMonitors(value model.MonitorStatus, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err == nil {
		value = cloneMonitorStatus(value)
	}
	setModule(&s.monitors, value, err, s.now())
}

func (s *Store) SetDiskHealth(value []model.DiskHealthStatus, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err == nil {
		value = append([]model.DiskHealthStatus(nil), value...)
	}
	setModule(&s.diskHealth, value, err, s.now())
}

func (s *Store) SetMemory(value model.MemoryStatus, err error) {
	s.SetMemoryAt(value, err, s.now())
}

func (s *Store) SetMemoryAt(value model.MemoryStatus, err error, readAt time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	setModule(&s.memory, value, err, readAt)
}

func (s *Store) SetTrueNASDiskHealth(value []model.DiskHealthStatus, err error) {
	s.SetTrueNASDiskHealthAt(value, err, s.now())
}

func (s *Store) SetTrueNASDiskHealthAt(value []model.DiskHealthStatus, err error, readAt time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	setModule(&s.trueNASDiskHealth, append([]model.DiskHealthStatus(nil), value...), err, readAt)
}

func (s *Store) SetReplication(value model.ReplicationStatus, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	setModule(&s.replication, value, err, s.now())
}

func (s *Store) Snapshot() model.Snapshot {
	s.mu.RLock()
	now := s.now()
	snapshot := model.Snapshot{
		SchemaVersion:      model.SchemaVersion,
		Version:            s.version,
		ServerTime:         now,
		SnapshotAt:         now,
		Connected:          s.connected,
		System:             s.system,
		Realtime:           s.realtime,
		Pools:              s.pools,
		Disks:              s.disks,
		Apps:               s.apps,
		Alerts:             s.alerts,
		Weather:            s.weather,
		Home:               s.home,
		HomePower:          s.homePower,
		Downloads:          s.downloads,
		Plex:               s.plex,
		Jellyfin:           s.jellyfin,
		Monitors:           s.monitors,
		DiskHealth:         s.diskHealth,
		ScrutinyDiskHealth: s.diskHealth,
		TrueNASDiskHealth:  s.trueNASDiskHealth,
		Memory:             s.memory,
		Replication:        s.replication,
	}
	snapshot.Realtime.Data.NetworkInterfaces = append([]model.NetworkInterfaceStatus(nil), s.realtime.Data.NetworkInterfaces...)
	snapshot.Pools.Data = append([]model.PoolStatus(nil), s.pools.Data...)
	snapshot.Disks.Data = append([]model.DiskStatus(nil), s.disks.Data...)
	snapshot.Apps.Data = append([]model.AppStatus(nil), s.apps.Data...)
	snapshot.Alerts.Data = append([]model.AlertStatus(nil), s.alerts.Data...)
	snapshot.Home.Data = cloneFanStatus(s.home.Data)
	snapshot.Downloads.Data = cloneDownloadStatus(s.downloads.Data)
	snapshot.Plex.Data = cloneMediaStatus(s.plex.Data)
	snapshot.Jellyfin.Data = cloneMediaStatus(s.jellyfin.Data)
	snapshot.Monitors.Data = cloneMonitorStatus(s.monitors.Data)
	snapshot.Weather.Data = cloneWeatherStatus(s.weather.Data)
	snapshot.DiskHealth.Data = append([]model.DiskHealthStatus(nil), s.diskHealth.Data...)
	snapshot.ScrutinyDiskHealth.Data = append([]model.DiskHealthStatus(nil), s.diskHealth.Data...)
	snapshot.TrueNASDiskHealth.Data = append([]model.DiskHealthStatus(nil), s.trueNASDiskHealth.Data...)
	intervals := s.staleAfter
	s.mu.RUnlock()

	snapshot.System.Stale = stale(now, snapshot.System.UpdatedAt, intervals.System)
	snapshot.Realtime.Stale = stale(now, snapshot.Realtime.UpdatedAt, intervals.Realtime)
	snapshot.Pools.Stale = stale(now, snapshot.Pools.UpdatedAt, intervals.Pools)
	snapshot.Disks.Stale = stale(now, snapshot.Disks.UpdatedAt, intervals.Disks)
	snapshot.Apps.Stale = stale(now, snapshot.Apps.UpdatedAt, intervals.Apps)
	snapshot.Alerts.Stale = stale(now, snapshot.Alerts.UpdatedAt, intervals.Alerts)
	snapshot.Weather.Stale = stale(now, snapshot.Weather.UpdatedAt, intervals.Weather)
	if components := snapshot.Weather.Data.Components; components != nil {
		snapshot.Weather.Data = weather.ProjectAt(snapshot.Weather.Data, now)
		components = snapshot.Weather.Data.Components
		unavailable := false
		for _, source := range []*model.WeatherComponent{&components.Current, &components.Rain, &components.Alerts, &components.Forecast} {
			source.Stale = source.Stale || source.UpdatedAt.IsZero() || !now.Before(source.ExpiresAt)
			unavailable = unavailable || source.Stale || source.Error != ""
		}
		if source := components.Hourly; source != nil {
			source.Stale = source.Stale || source.UpdatedAt.IsZero() || !now.Before(source.ExpiresAt)
			unavailable = unavailable || source.Stale || source.Error != ""
		}
		if hint := weather.RainCountdown(snapshot.Weather.Data, now); hint != "" {
			snapshot.Weather.Data.RainSummary = hint
		}
		snapshot.Weather.Partial = unavailable && !snapshot.Weather.UpdatedAt.IsZero()
	}
	snapshot.Home.Stale = stale(now, snapshot.Home.UpdatedAt, intervals.Home)
	snapshot.HomePower.Stale = stale(now, snapshot.HomePower.UpdatedAt, intervals.HomePower)
	snapshot.Downloads.Stale = stale(now, snapshot.Downloads.UpdatedAt, intervals.Downloads)
	snapshot.Plex.Stale = stale(now, snapshot.Plex.UpdatedAt, intervals.Plex)
	snapshot.Jellyfin.Stale = stale(now, snapshot.Jellyfin.UpdatedAt, intervals.Jellyfin)
	snapshot.Monitors.Stale = stale(now, snapshot.Monitors.UpdatedAt, intervals.Monitors)
	snapshot.DiskHealth.Stale = stale(now, snapshot.DiskHealth.UpdatedAt, intervals.DiskHealth)
	snapshot.ScrutinyDiskHealth.Stale = snapshot.DiskHealth.Stale
	snapshot.TrueNASDiskHealth.Stale = stale(now, snapshot.TrueNASDiskHealth.UpdatedAt, intervals.Alerts)
	snapshot.DiskHealth = combineDiskHealth(snapshot.ScrutinyDiskHealth, snapshot.TrueNASDiskHealth)
	snapshot.Memory.Stale = stale(now, snapshot.Memory.UpdatedAt, intervals.Memory)
	snapshot.Replication.Stale = stale(now, snapshot.Replication.UpdatedAt, intervals.Replication)
	return snapshot
}

func combineDiskHealth(sources ...model.Module[[]model.DiskHealthStatus]) model.Module[[]model.DiskHealthStatus] {
	result := model.Module[[]model.DiskHealthStatus]{}
	found := false
	for _, source := range sources {
		if source.UpdatedAt.IsZero() && source.Error == "" {
			continue
		}
		found = true
		if source.Stale || source.Error != "" {
			result.Stale = result.Stale || source.Stale
			if source.Error != "" {
				result.Error = source.Error
			}
		} else {
			result.Data = append(result.Data, source.Data...)
		}
		if source.UpdatedAt.After(result.UpdatedAt) {
			result.UpdatedAt = source.UpdatedAt
		}
	}
	if !found {
		result.Stale = true
	}
	result.Partial = len(result.Data) > 0 && (result.Stale || result.Error != "")
	return result
}

func cloneWeatherStatus(value model.WeatherStatus) model.WeatherStatus {
	if value.Components != nil {
		copy := *value.Components
		if copy.Hourly != nil {
			hourly := *copy.Hourly
			copy.Hourly = &hourly
		}
		value.Components = &copy
	}
	if value.FeelsLike != nil {
		copy := *value.FeelsLike
		value.FeelsLike = &copy
	}
	if value.HumidityPercent != nil {
		copy := *value.HumidityPercent
		value.HumidityPercent = &copy
	}
	if value.WindScale != nil {
		copy := *value.WindScale
		value.WindScale = &copy
	}
	if value.WindGustMetersPerSecond != nil {
		copy := *value.WindGustMetersPerSecond
		value.WindGustMetersPerSecond = &copy
	}
	if value.UVIndex != nil {
		copy := *value.UVIndex
		value.UVIndex = &copy
	}
	value.Warnings = append([]model.WeatherWarning(nil), value.Warnings...)
	value.Forecasts = append([]model.WeatherForecast(nil), value.Forecasts...)
	for i := range value.Forecasts {
		value.Forecasts[i] = value.Forecasts[i].Clone()
	}
	if value.TodayForecast != nil {
		copy := value.TodayForecast.Clone()
		value.TodayForecast = &copy
	}
	value.RainPoints = append([]model.RainPoint(nil), value.RainPoints...)
	value.Hourly = append([]model.WeatherHour(nil), value.Hourly...)
	return value
}

func cloneDownloadStatus(value model.DownloadStatus) model.DownloadStatus {
	value.Items = append([]model.DownloadItem(nil), value.Items...)
	return value
}

func cloneMediaStatus(value model.MediaStatus) model.MediaStatus {
	value.Sessions = append([]model.MediaSession(nil), value.Sessions...)
	return value
}

func cloneMonitorStatus(value model.MonitorStatus) model.MonitorStatus {
	value.DownNames = append([]string(nil), value.DownNames...)
	return value
}

func cloneFanStatus(value model.FanStatus) model.FanStatus {
	if value.OnSince != nil {
		copy := *value.OnSince
		value.OnSince = &copy
	}
	if value.Percentage != nil {
		copy := *value.Percentage
		value.Percentage = &copy
	}
	if value.Oscillating != nil {
		copy := *value.Oscillating
		value.Oscillating = &copy
	}
	return value
}

func setModule[T any](module *model.Module[T], value T, err error, now time.Time) {
	if err != nil {
		module.Error = publicErrorCode(err)
		return
	}
	module.Data = value
	module.UpdatedAt = now
	module.Error = ""
	module.Stale = false
}

func stale(now, updated time.Time, interval time.Duration) bool {
	if updated.IsZero() {
		return true
	}
	if interval <= 0 || now.Before(updated) {
		return false
	}
	return now.Sub(updated) > 3*interval
}

func publicErrorCode(err error) string {
	if err == nil {
		return ""
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return "timeout"
	}
	message := strings.ToLower(err.Error())
	switch {
	case strings.Contains(message, "deadline"), strings.Contains(message, "timeout"):
		return "timeout"
	case strings.Contains(message, "unauthorized"), strings.Contains(message, "authentication"), strings.Contains(message, "permission"), strings.Contains(message, "forbidden"):
		return "unauthorized"
	case strings.Contains(message, "method not found"), strings.Contains(message, "unsupported"), strings.Contains(message, "not implemented"):
		return "unsupported"
	case strings.Contains(message, "not_found"), strings.Contains(message, "not found"):
		return "not_found"
	default:
		return "unavailable"
	}
}
