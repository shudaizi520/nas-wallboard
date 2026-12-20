package dashboard

import (
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"example.com/nas-wallboard/internal/config"
	"example.com/nas-wallboard/internal/model"
)

const dash = "—"

var normalAppStates = map[string]bool{"RUNNING": true, "HEALTHY": true, "READY": true, "ONLINE": true}
var failedAppStates = map[string]bool{"CRASHED": true, "ERROR": true, "FAILED": true, "FAULTED": true, "OFFLINE": true, "STOPPED": true}

type Builder struct {
	mu             sync.RWMutex
	theme          string
	width          int
	metrics        []config.MetricConfig
	activities     []config.ActivityConfig
	legacyDiskMode bool
}

func New(cfg config.DashboardConfig) (*Builder, error) {
	prepared, err := prepare(cfg)
	if err != nil {
		return nil, err
	}
	return &Builder{theme: prepared.theme, width: prepared.width, metrics: prepared.metrics, activities: prepared.activities, legacyDiskMode: prepared.legacyDiskMode}, nil
}

type preparedConfig struct {
	theme          string
	width          int
	metrics        []config.MetricConfig
	activities     []config.ActivityConfig
	legacyDiskMode bool
}

func prepare(cfg config.DashboardConfig) (preparedConfig, error) {
	width := cfg.Width
	if width == 0 {
		width = config.DashboardDefaultWidth
	}
	if width < config.DashboardMinWidth || width > config.DashboardMaxWidth {
		return preparedConfig{}, fmt.Errorf("dashboard width is outside the supported range")
	}

	metrics := append([]config.MetricConfig(nil), cfg.Metrics...)
	legacyDiskMode := cfg.Metrics == nil
	if cfg.Metrics == nil {
		metrics = []config.MetricConfig{{Type: config.MetricTypeCPU}, {Type: config.MetricTypeDiskTemperature}}
	}
	activities := append([]config.ActivityConfig(nil), cfg.Activities...)
	if cfg.Activities == nil {
		activities = []config.ActivityConfig{
			{Type: config.ActivityTypeTrueNASAlerts, Limit: 2},
			{Type: config.ActivityTypeAppHealth},
			{Type: config.ActivityTypeAppUpdates},
			{Type: config.ActivityTypeHomeAssistantFan},
		}
	}

	for _, metric := range metrics {
		if metric.Type == config.MetricTypeNetwork && !config.ValidNetworkInterface(metric.Interface) {
			return preparedConfig{}, fmt.Errorf("dashboard network interface is invalid")
		}
		if metric.Type != config.MetricTypeCPU && metric.Type != config.MetricTypeCPUTemperature && metric.Type != config.MetricTypeDiskTemperature && metric.Type != config.MetricTypeNetwork && metric.Type != config.MetricTypePoolCapacity {
			return preparedConfig{}, fmt.Errorf("dashboard metric %q is not available", metric.Type)
		}
	}
	for _, activity := range activities {
		switch activity.Type {
		case config.ActivityTypeTrueNASAlerts, config.ActivityTypeAppHealth, config.ActivityTypeAppUpdates, config.ActivityTypeHomeAssistantFan, config.ActivityTypeQBittorrent, config.ActivityTypePlex, config.ActivityTypeJellyfin, config.ActivityTypeUptimeKuma, config.ActivityTypeWeather, config.ActivityTypeMemoryPressure, config.ActivityTypeSMARTExceptions, config.ActivityTypeReplicationExceptions:
		default:
			return preparedConfig{}, fmt.Errorf("dashboard activity %q is not available", activity.Type)
		}
	}

	return preparedConfig{theme: config.DesktopTheme(cfg.Theme), width: width, metrics: metrics, activities: activities, legacyDiskMode: legacyDiskMode}, nil
}

func (b *Builder) Update(cfg config.DashboardConfig) error {
	prepared, err := prepare(cfg)
	if err != nil {
		return err
	}
	b.mu.Lock()
	b.theme = prepared.theme
	b.width = prepared.width
	b.metrics = prepared.metrics
	b.activities = prepared.activities
	b.legacyDiskMode = prepared.legacyDiskMode
	b.mu.Unlock()
	return nil
}

func (b *Builder) Build(snapshot model.Snapshot, now time.Time) View {
	b.mu.RLock()
	theme, width := b.theme, b.width
	metrics := append([]config.MetricConfig(nil), b.metrics...)
	activities := append([]config.ActivityConfig(nil), b.activities...)
	legacyDiskMode := b.legacyDiskMode
	b.mu.RUnlock()
	view := View{Theme: theme, Width: width, ConnectionTone: "bad", Uptime: compactUptime(snapshot.System), NASPower: compactNASPower(snapshot.HomePower), Metrics: make([]Metric, 0, len(metrics)), Activities: []Activity{}}
	if snapshot.Connected {
		view.ConnectionTone = "good"
	}
	if !snapshot.Connected || snapshot.Realtime.Stale || snapshot.Realtime.Error != "" {
		view.DataStatus = "数据过期"
		view.ConnectionTone = "bad"
	}
	for _, configured := range metrics {
		switch configured.Type {
		case config.MetricTypeCPU:
			view.Metrics = append(view.Metrics, cpuMetric(snapshot.Realtime))
		case config.MetricTypeCPUTemperature:
			view.Metrics = append(view.Metrics, cpuTemperatureMetric(snapshot.Realtime))
		case config.MetricTypeDiskTemperature:
			health := snapshot.DiskHealth
			if !snapshot.ScrutinyDiskHealth.UpdatedAt.IsZero() {
				health = snapshot.ScrutinyDiskHealth
			}
			view.Metrics = append(view.Metrics, diskMetric(snapshot.Disks, health, configured.Match, legacyDiskMode))
		case config.MetricTypeNetwork:
			view.Metrics = append(view.Metrics, networkMetric(snapshot.Realtime, configured.Interface))
		case config.MetricTypePoolCapacity:
			view.Metrics = append(view.Metrics, poolCapacityMetric(snapshot.Pools, configured))
		}
	}
	for _, configured := range activities {
		switch configured.Type {
		case config.ActivityTypeTrueNASAlerts:
			view.Activities = append(view.Activities, alertActivities(snapshot.Alerts, configured.Limit)...)
		case config.ActivityTypeAppHealth:
			view.Activities = append(view.Activities, appHealthActivities(snapshot.Apps)...)
		case config.ActivityTypeAppUpdates:
			if activity, ok := appUpdatesActivity(snapshot.Apps); ok {
				view.Activities = append(view.Activities, activity)
			}
		case config.ActivityTypeHomeAssistantFan:
			if activity, ok := fanActivity(snapshot.Home, effectiveNow(snapshot, now)); ok {
				view.Activities = append(view.Activities, activity)
			}
		case config.ActivityTypeQBittorrent:
			if activity, ok := downloadsActivity(snapshot.Downloads); ok {
				view.Activities = append(view.Activities, activity)
			}
		case config.ActivityTypePlex:
			view.Activities = append(view.Activities, limitedActivities(mediaActivities(snapshot.Plex, "plex", "Plex", effectiveNow(snapshot, now)), configured.Limit)...)
		case config.ActivityTypeJellyfin:
			view.Activities = append(view.Activities, limitedActivities(mediaActivities(snapshot.Jellyfin, "jellyfin", "Jellyfin", effectiveNow(snapshot, now)), configured.Limit)...)
		case config.ActivityTypeUptimeKuma:
			if activity, ok := monitorActivity(snapshot.Monitors); ok {
				view.Activities = append(view.Activities, activity)
			}
		case config.ActivityTypeWeather:
			at := effectiveNow(snapshot, now)
			rows := weatherActivities(snapshot.Weather)
			if len(rows) > 0 {
				if rows[0].Value != "不可用" {
					rows[0].LightPhase = weatherLightAt(snapshot.Weather.Data.ConditionCode, snapshot.Weather.Data, at)
					rows[0].Icon = lightIcon(rows[0].Icon, rows[0].LightPhase)
				}
				initializeWeatherReminders(&rows[0])
				addHourlyWeather(&rows[0], snapshot.Weather, at)
				addTodayMainWeather(&rows[0], snapshot.Weather.Data, at)
			}
			view.Activities = append(view.Activities, rows...)
		case config.ActivityTypeMemoryPressure:
			if activity, ok := memoryPressureActivity(snapshot.Memory, configured); ok {
				view.Activities = append(view.Activities, activity)
			}
		case config.ActivityTypeSMARTExceptions:
			if activity, ok := smartExceptionsActivity(snapshot.DiskHealth); ok {
				view.Activities = append(view.Activities, activity)
			}
		case config.ActivityTypeReplicationExceptions:
			if activity, ok := replicationExceptionsActivity(snapshot.Replication); ok {
				view.Activities = append(view.Activities, activity)
			}
		}
	}
	return view
}

func limitedActivities(items []Activity, limit int) []Activity {
	if limit > 0 && len(items) > limit {
		return items[:limit]
	}
	return items
}

func compactUptime(module model.Module[model.SystemStatus]) string {
	if module.Stale || module.Error != "" || module.Data.UptimeSeconds <= 0 {
		return ""
	}
	duration := time.Duration(module.Data.UptimeSeconds) * time.Second
	days := int64(duration / (24 * time.Hour))
	hours := int64(duration/time.Hour) % 24
	minutes := int64(duration/time.Minute) % 60
	if days > 0 {
		if hours > 0 {
			return fmt.Sprintf("%d天 %d小时", days, hours)
		}
		return fmt.Sprintf("%d天", days)
	}
	if hours > 0 {
		if minutes > 0 {
			return fmt.Sprintf("%d小时 %d分", hours, minutes)
		}
		return fmt.Sprintf("%d小时", hours)
	}
	if minutes > 0 {
		return fmt.Sprintf("%d分", minutes)
	}
	return ""
}

func compactNASPower(module model.Module[model.PowerStatus]) string {
	if module.Stale || module.Error != "" || !module.Data.Available || invalidNumber(module.Data.Watts) || module.Data.Watts < 0 {
		return ""
	}
	return strconv.Itoa(int(math.Round(module.Data.Watts))) + "W"
}

func monitorActivity(module model.Module[model.MonitorStatus]) (Activity, bool) {
	if module.Stale || module.Error != "" {
		return Activity{ID: "uptime-unavailable", Icon: "uptime", Tone: "bad", Title: "服务监控", Value: "不可用"}, true
	}
	if len(module.Data.DownNames) == 0 {
		return Activity{}, false
	}
	return Activity{
		ID: "uptime", Icon: "uptime", Tone: "bad", Title: "服务异常",
		Value: strconv.Itoa(len(module.Data.DownNames)), Detail: strings.Join(module.Data.DownNames, " · "),
	}, true
}

func mediaActivities(module model.Module[model.MediaStatus], id, title string, now time.Time) []Activity {
	if module.Stale || module.Error != "" {
		return []Activity{{ID: id + "-unavailable", Icon: "play", Tone: "bad", Title: title, Value: "不可用"}}
	}
	if len(module.Data.Sessions) == 0 {
		return nil
	}
	activities := make([]Activity, 0, len(module.Data.Sessions))
	for index, session := range module.Data.Sessions {
		activityID := id
		if len(module.Data.Sessions) > 1 {
			activityID = fmt.Sprintf("%s:%d", id, index)
		}
		state := "播放"
		if session.Paused {
			state = "暂停"
		}
		details := []string{state}
		if device := strings.TrimSpace(session.Device); device != "" {
			details = append(details, device)
		}
		var playback *Playback
		if id == "plex" && (session.Kind == "music" || session.Kind == "video") {
			pos := max(int64(0), session.ProgressMillis)
			duration := max(int64(0), session.DurationMillis)
			// Do not extrapolate beyond one active poll, during buffering, or on pause.
			if age := now.Sub(module.UpdatedAt); session.Playing && !session.Paused && !module.UpdatedAt.IsZero() && age > 0 && pos < duration {
				pos += min(duration-pos, min(age, 15*time.Second).Milliseconds())
			}
			playback = &Playback{Kind: session.Kind, Title: firstNonEmpty(session.MediaTitle, session.Title), Creator: session.Creator, Device: session.Device, Paused: session.Paused, Cover: session.CoverID, Position: min(pos, duration), Duration: duration}
		}
		activities = append(activities, Activity{
			Playback: playback,
			ID:       activityID, Icon: "play", Tone: "active", Title: title,
			Value: firstNonEmpty(strings.TrimSpace(session.Title), "媒体"), Detail: strings.Join(details, " · "),
		})
	}
	return activities
}

func downloadsActivity(module model.Module[model.DownloadStatus]) (Activity, bool) {
	if module.Stale || module.Error != "" {
		return Activity{ID: "downloads-unavailable", Icon: "download", Tone: "bad", Title: "下载", Value: "不可用"}, true
	}
	if module.Data.ActiveCount <= 0 {
		return Activity{}, false
	}
	value := strconv.Itoa(module.Data.ActiveCount) + " 个"
	if module.Data.DownloadBps > 0 {
		value += " · " + formatBytesPerSecond(module.Data.DownloadBps)
	}
	progress := make(ProgressList, 0, len(module.Data.Items))
	for _, item := range module.Data.Items {
		percent := int(math.Round(item.ProgressPercent))
		if percent < 0 {
			percent = 0
		}
		if percent > 100 {
			percent = 100
		}
		progress = append(progress, percent)
	}
	return Activity{ID: "downloads", Icon: "download", Tone: "active", Title: "下载", Value: value, Progress: &progress}, true
}

func formatBytesPerSecond(value int64) string {
	if value >= 1_000_000 {
		return compactNumber(float64(value)/1_000_000) + " MB/s"
	}
	if value >= 1_000 {
		return compactNumber(float64(value)/1_000) + " KB/s"
	}
	return strconv.FormatInt(value, 10) + " B/s"
}

func cpuMetric(module model.Module[model.RealtimeStatus]) Metric {
	metric := Metric{ID: "cpu", Icon: "cpu", Value: dash, Tone: "bad"}
	if module.Stale || module.Error != "" || math.IsNaN(module.Data.CPUPercent) || math.IsInf(module.Data.CPUPercent, 0) {
		return metric
	}
	metric.Value = compactNumber(module.Data.CPUPercent) + "%"
	metric.Tone = "neutral"
	return metric
}

func cpuTemperatureMetric(module model.Module[model.RealtimeStatus]) Metric {
	metric := Metric{ID: "cpu_temperature", Icon: "cpu", Value: dash, Tone: "bad"}
	temperature := module.Data.CPUTemperatureCelsius
	if module.Stale || module.Error != "" || temperature <= 0 || math.IsNaN(temperature) || math.IsInf(temperature, 0) {
		return metric
	}
	metric.Value = compactNumber(temperature) + "°"
	metric.Tone = firstNonEmpty(module.Data.TemperatureTone, "neutral")
	return metric
}

func networkMetric(module model.Module[model.RealtimeStatus], identifier string) Metric {
	metric := Metric{ID: "network", Icon: "network", Value: dash, Tone: "bad"}
	if module.Stale || module.Error != "" {
		return metric
	}
	rx, tx := module.Data.NetworkRxBps, module.Data.NetworkTxBps
	if identifier != "" {
		found := false
		for _, sample := range module.Data.NetworkInterfaces {
			if sample.Identifier == identifier && sample.Available {
				rx, tx, found = sample.RxBps, sample.TxBps, true
				break
			}
		}
		if !found {
			return metric
		}
	}
	if invalidNumber(rx) || invalidNumber(tx) {
		return metric
	}
	metric.Value = "↓ " + compactRate(rx) + " ↑ " + compactRate(tx)
	metric.Tone = "neutral"
	return metric
}

func compactRate(value float64) string {
	if value >= 950_000 {
		return compactNumber(value/1_000_000) + " MB/s"
	}
	if value >= 1_000 {
		return compactNumber(value/1_000) + " KB/s"
	}
	return compactNumber(value) + " B/s"
}

func invalidNumber(value float64) bool {
	return value < 0 || math.IsNaN(value) || math.IsInf(value, 0)
}

// Weather temperatures can legitimately be below zero; rates and probabilities
// still use the stricter nonnegative check above.
func invalidTemperature(value float64) bool {
	return math.IsNaN(value) || math.IsInf(value, 0)
}

func poolCapacityMetric(module model.Module[[]model.PoolStatus], configured config.MetricConfig) Metric {
	metric := Metric{ID: config.MetricTypePoolCapacity, Icon: "disk", Value: dash, Tone: "bad"}
	if module.Stale || module.Error != "" || len(module.Data) == 0 {
		return metric
	}
	selected := module.Data[0]
	if configured.Name != "" {
		found := false
		for _, pool := range module.Data {
			if pool.Name == configured.Name {
				selected = pool
				found = true
				break
			}
		}
		if !found {
			return metric
		}
	}
	warning, critical := configured.WarningPercent, configured.CriticalPercent
	if warning <= 0 {
		warning = 80
	}
	if critical <= 0 {
		critical = 90
	}
	metric.Value = firstNonEmpty(strings.TrimSpace(selected.Name), "存储池") + " · " + compactNumber(selected.UsedPercent) + "%"
	metric.Tone = "neutral"
	if !selected.Healthy || strings.ToUpper(selected.Status) != "ONLINE" || selected.UsedPercent >= critical {
		metric.Tone = "bad"
	} else if selected.UsedPercent >= warning {
		metric.Tone = "warn"
	}
	return metric
}

func memoryPressureActivity(module model.Module[model.MemoryStatus], configured config.ActivityConfig) (Activity, bool) {
	if module.Stale || module.Error != "" || module.Data.TotalBytes == 0 {
		return Activity{ID: "memory-pressure", Icon: "cpu", Tone: "bad", Title: "可用内存", Value: "不可用"}, true
	}
	warning, critical := configured.WarningPercent, configured.CriticalPercent
	if warning <= 0 {
		warning = 15
	}
	if critical <= 0 {
		critical = 8
	}
	if module.Data.AvailablePercent > warning {
		return Activity{}, false
	}
	tone := "warn"
	if module.Data.AvailablePercent <= critical {
		tone = "bad"
	}
	return Activity{ID: "memory-pressure", Icon: "cpu", Tone: tone, Title: "可用内存", Value: "剩余 " + compactNumber(module.Data.AvailablePercent) + "%", Detail: "可用 " + compactBytes(module.Data.AvailableBytes)}, true
}

func smartExceptionsActivity(module model.Module[[]model.DiskHealthStatus]) (Activity, bool) {
	if (module.Stale || module.Error != "") && !module.Partial {
		return Activity{ID: "smart-exceptions", Icon: "disk", Tone: "bad", Title: "硬盘健康", Value: "不可用"}, true
	}
	failed, unknown := 0, 0
	for _, disk := range module.Data {
		switch disk.State {
		case "failed":
			failed++
		case "healthy":
		default:
			unknown++
		}
	}
	if failed == 0 && unknown == 0 {
		if module.Stale || module.Error != "" {
			return Activity{ID: "smart-exceptions", Icon: "disk", Tone: "bad", Title: "硬盘健康", Value: "部分数据不可用"}, true
		}
		return Activity{}, false
	}
	activity := Activity{ID: "smart-exceptions", Icon: "disk", Tone: "warn", Title: "硬盘健康"}
	if failed > 0 {
		activity.Tone = "bad"
		activity.Value = fmt.Sprintf("%d 个故障", failed)
	} else {
		activity.Value = fmt.Sprintf("%d 个未知", unknown)
	}
	if unknown > 0 && failed > 0 {
		activity.Detail = fmt.Sprintf("另有 %d 个状态未知", unknown)
	}
	if module.Stale || module.Error != "" {
		activity.Detail = strings.TrimSpace(activity.Detail + " 部分数据不可用")
	}
	return activity, true
}

func replicationExceptionsActivity(module model.Module[model.ReplicationStatus]) (Activity, bool) {
	if module.Stale || module.Error != "" {
		return Activity{ID: "replication-exceptions", Icon: "alert", Tone: "bad", Title: "复制任务", Value: "不可用"}, true
	}
	if module.Data.Failed == 0 && module.Data.NeverRun == 0 {
		return Activity{}, false
	}
	activity := Activity{ID: "replication-exceptions", Icon: "alert", Tone: "warn", Title: "复制任务"}
	if module.Data.Failed > 0 {
		activity.Tone = "bad"
		activity.Value = fmt.Sprintf("%d 个失败", module.Data.Failed)
	} else {
		activity.Value = fmt.Sprintf("%d 个从未运行", module.Data.NeverRun)
	}
	if module.Data.Failed > 0 && module.Data.NeverRun > 0 {
		activity.Detail = fmt.Sprintf("%d 个从未运行", module.Data.NeverRun)
	}
	return activity, true
}

func compactBytes(value uint64) string {
	const (
		gib = uint64(1 << 30)
		mib = uint64(1 << 20)
	)
	if value >= gib {
		return compactNumber(float64(value)/float64(gib)) + " GB"
	}
	if value >= mib {
		return compactNumber(float64(value)/float64(mib)) + " MB"
	}
	return strconv.FormatUint(value, 10) + " B"
}

func diskMetric(module model.Module[[]model.DiskStatus], health model.Module[[]model.DiskHealthStatus], match config.DiskMatchConfig, legacy bool) Metric {
	metric := Metric{ID: "disk_temperature", Icon: "disk", Value: dash, Tone: "bad"}
	if module.Stale || module.Error != "" || len(module.Data) == 0 {
		return metric
	}
	var selected model.DiskStatus
	if legacy {
		selected = module.Data[0]
		for _, disk := range module.Data[1:] {
			if disk.Temperature > selected.Temperature {
				selected = disk
			}
		}
	} else {
		var err error
		selected, err = SelectDisk(module.Data, match)
		if err != nil {
			return metric
		}
	}
	if math.IsNaN(selected.Temperature) || math.IsInf(selected.Temperature, 0) {
		return metric
	}
	metric.Value = compactNumber(selected.Temperature) + "°"
	metric.Tone = firstNonEmpty(selected.TemperatureTone, "neutral")
	if state, matched := selectedDiskHealth(health, selected); matched && state == "failed" {
		metric.Value += " · SMART"
		metric.Tone = "bad"
	}
	return metric
}

func selectedDiskHealth(module model.Module[[]model.DiskHealthStatus], disk model.DiskStatus) (string, bool) {
	if module.Stale || module.Error != "" || len(module.Data) == 0 || strings.TrimSpace(disk.Model) == "" || disk.SizeBytes == 0 {
		return "", false
	}
	matches := make([]model.DiskHealthStatus, 0, 1)
	for _, candidate := range module.Data {
		if candidate.Model == disk.Model && candidate.SizeBytes == disk.SizeBytes {
			matches = append(matches, candidate)
		}
	}
	if len(matches) > 1 && disk.Name != "" {
		for _, candidate := range matches {
			if candidate.Name == disk.Name {
				return recognizedDiskHealth(candidate.State)
			}
		}
	}
	if len(matches) == 1 {
		return recognizedDiskHealth(matches[0].State)
	}
	return "", false
}

func recognizedDiskHealth(state string) (string, bool) {
	state = strings.ToLower(strings.TrimSpace(state))
	if state != "healthy" && state != "failed" {
		return "", false
	}
	return state, true
}

func weatherActivity(module model.Module[model.WeatherStatus]) (Activity, bool) {
	weather := module.Data
	if !weather.Enabled {
		return Activity{}, false
	}
	currentUnavailable := module.Stale || module.Error != ""
	componentNotice := ""
	lastKnownWarning := false
	if sources := weather.Components; sources != nil {
		currentUnavailable = !weatherComponentAvailable(sources.Current)
		if !weatherComponentAvailable(sources.Rain) {
			weather.RainSummary = ""
			componentNotice = "降雨数据暂不可用"
		}
		if !weatherComponentAvailable(sources.Alerts) {
			lastKnownWarning = !sources.Alerts.UpdatedAt.IsZero() && !sources.Alerts.Stale && len(weather.Warnings) > 0
			if lastKnownWarning {
				if componentNotice != "" {
					componentNotice += " · "
				}
				componentNotice += "预警更新失败"
			} else {
				weather.Warnings = nil
				if componentNotice != "" {
					componentNotice = "降雨/预警暂不可用"
				} else {
					componentNotice = "预警数据暂不可用"
				}
			}
		}
		if !weatherComponentAvailable(sources.Forecast) {
			if componentNotice != "" {
				componentNotice += " · "
			}
			componentNotice += "日预报暂不可用"
		}
	}
	if currentUnavailable || invalidTemperature(weather.Temperature) || strings.TrimSpace(weather.Condition) == "" {
		missing := Activity{ID: "weather", Icon: "weather-unknown", Tone: "bad", Value: "不可用", Detail: "天气暂不可用"}
		if sources := weather.Components; sources != nil && (weatherComponentAvailable(sources.Alerts) || lastKnownWarning) {
			if summary, warningTone, parts := weatherWarningSummary(weather.Warnings); summary != "" {
				if lastKnownWarning {
					summary = "上次预警：" + summary
				}
				missing.Detail = summary + " · 天气暂不可用"
				if lastKnownWarning {
					missing.Detail += " · 预警更新失败"
				}
				missing.Tone = warningTone
				missing.DetailParts = decorateWeatherWarningParts(missing.Detail, parts)
			}
		}
		return missing, true
	}
	value := weatherTemperature(weather.Temperature, weather.Units) + " · " + strings.TrimSpace(weather.Condition)
	detail := compactRainSummary(weather.RainSummary)
	dry := detail == "未来2小时无明显降雨" || detail == "暂未见明显降雨"
	tone := "active"
	var warningParts *DetailPartList
	if dry {
		detail = ""
	}
	if dry {
		if hazard := weatherHazardDetail(weather); hazard != "" {
			detail = hazard
			tone = "warn"
		}
	}
	if len(weather.Warnings) > 0 {
		if summary, warningTone, parts := weatherWarningSummary(weather.Warnings); summary != "" {
			rainDetail := detail
			detail = summary
			if lastKnownWarning {
				detail = "上次预警：" + detail
			}
			tone = warningTone
			warningParts = parts
			if !dry && rainDetail != "" && !strings.Contains(detail, rainDetail) {
				detail += "\n" + rainDetail
			}
		}
	}
	if !dry {
		if hazard := weatherHazardDetail(weather); hazard != "" && !strings.Contains(detail, hazard) {
			if detail == "" {
				detail = hazard
			} else {
				detail += " · " + hazard
			}
			if tone == "active" {
				tone = "warn"
			}
		}
	} else if hazard := weatherHazardDetail(weather); hazard != "" && !strings.Contains(detail, hazard) {
		detail += " · " + hazard
	}
	if componentNotice != "" {
		if detail != "" {
			detail += " · "
		}
		detail += componentNotice
		if tone == "active" {
			tone = "warn"
		}
	}
	activity := Activity{ID: "weather", Icon: weatherIcon(weather.ConditionCode), Tone: tone, ValueTone: "neutral", Value: value, Detail: detail, DetailParts: decorateWeatherWarningParts(detail, warningParts)}
	return activity, true
}

func weatherComponentAvailable(source model.WeatherComponent) bool {
	return !source.UpdatedAt.IsZero() && !source.Stale && source.Error == ""
}

func weatherTemperature(celsius float64, units string) string {
	if units == "imperial" {
		return compactNumber(math.Round(celsius*9/5+32)) + "°F"
	}
	return compactNumber(math.Round(celsius)) + "°"
}

func weatherHazardDetail(weather model.WeatherStatus) string {
	wind := ""
	reportedWindScale := -1
	if weather.WindScale != nil && *weather.WindScale >= 6 && *weather.WindScale <= 17 {
		reportedWindScale = *weather.WindScale
		wind = "强风" + strconv.Itoa(reportedWindScale) + "级"
	}
	if weather.WindGustMetersPerSecond != nil {
		gust := *weather.WindGustMetersPerSecond
		if !invalidNumber(gust) && gust >= 17.2 {
			gustScale := beaufortScale(gust)
			if gustScale > reportedWindScale {
				wind = "阵风" + strconv.Itoa(gustScale) + "级"
			}
		}
	}

	uv := ""
	if weather.UVIndex != nil {
		index := *weather.UVIndex
		if !invalidNumber(index) && index >= 8 && index <= 15 {
			label := "很强"
			if index >= 11 {
				label = "极强"
			}
			uv = "紫外线" + label + " · 指数" + compactNumber(math.Round(index))
		}
	}

	if wind != "" && uv != "" {
		return wind + " · 紫外线" + compactNumber(math.Round(*weather.UVIndex))
	}
	if wind != "" {
		return wind
	}
	return uv
}

func beaufortScale(metersPerSecond float64) int {
	lowerBounds := [...]float64{0, 0.3, 1.6, 3.4, 5.5, 8, 10.8, 13.9, 17.2, 20.8, 24.5, 28.5, 32.7, 37, 41.5, 46.2, 51, 56.1}
	for scale := len(lowerBounds) - 1; scale > 0; scale-- {
		if metersPerSecond >= lowerBounds[scale] {
			return scale
		}
	}
	return 0
}

func weatherActivities(module model.Module[model.WeatherStatus]) []Activity {
	current, ok := weatherActivity(module)
	if !ok {
		return nil
	}
	result := []Activity{current}
	forecastUnavailable := module.Stale || module.Error != ""
	if components := module.Data.Components; components != nil {
		forecastUnavailable = !weatherComponentAvailable(components.Forecast)
	}
	if forecastUnavailable {
		return result
	}
	if days := weatherForecastDays(module.Data); len(days) > 0 {
		result[0].ForecastDays = &days
	}
	for _, forecast := range module.Data.Forecasts {
		if len(result) == 3 {
			break
		}
		if strings.TrimSpace(forecast.Condition) == "" || invalidTemperature(forecast.TemperatureMin) || invalidTemperature(forecast.TemperatureMax) {
			continue
		}
		detail := weatherTemperature(forecast.TemperatureMin, module.Data.Units) + "–" + weatherTemperature(forecast.TemperatureMax, module.Data.Units)
		class, condition := dailyForecastPeriod(forecast, false).presentation()
		if rain := forecastProbabilityBadge(forecast.PrecipitationProbability, forecast.PrecipitationMissing); rain != "" {
			detail += " · 雨" + rain
		}
		result = append(result, Activity{
			ID: "weather:forecast:" + strconv.Itoa(len(result)-1), Icon: string(class), Tone: "neutral",
			Value: strings.TrimSpace(condition), Detail: detail,
		})
	}
	return result
}

func forecastProbability(probability float64, missing bool) string {
	if missing || invalidNumber(probability) || probability <= 0 || probability > 1 {
		return ""
	}
	if probability < 0.01 {
		return "<1%"
	}
	return compactNumber(math.Round(probability*100)) + "%"
}

func weatherForecastDays(weather model.WeatherStatus) WeatherDayList {
	forecasts := append([]model.WeatherForecast(nil), weather.Forecasts...)
	if weather.TodayForecast != nil {
		forecasts = append(forecasts, *weather.TodayForecast)
	}
	sort.SliceStable(forecasts, func(i, j int) bool { return forecasts[i].StartAt.Before(forecasts[j].StartAt) })
	days := WeatherDayList{}
	seen := map[string]bool{}
	weekdays := [...]string{"周日", "周一", "周二", "周三", "周四", "周五", "周六"}
	for _, forecast := range forecasts {
		if len(days) == model.WeatherDisplayDays {
			break
		}
		if forecast.StartAt.IsZero() || !forecast.EndAt.After(forecast.StartAt) || strings.TrimSpace(forecast.Condition) == "" || invalidTemperature(forecast.TemperatureMin) || invalidTemperature(forecast.TemperatureMax) || forecast.TemperatureMin > forecast.TemperatureMax {
			continue
		}
		date := forecast.StartAt.Format("2006-01-02")
		if seen[date] {
			continue
		}
		seen[date] = true
		label := weekdays[forecast.StartAt.Weekday()]
		if weather.TodayForecast != nil && date == weather.TodayForecast.StartAt.Format("2006-01-02") {
			label = "今天"
		}
		period, night := dailyForecastPeriod(forecast, false), dailyForecastPeriod(forecast, true)
		nightRisk := strings.TrimSpace(night.condition) != "" && night.protectionRank() >= 2 && night.protectionRank() > period.protectionRank()
		nightBadge := overnightBadge(period, night)
		if nightRisk {
			period = night
		}
		class, condition := period.presentation()
		rain := forecastProbabilityBadge(period.probability, period.probabilityMissing)
		if nightRisk {
			nightBadge = rain
		}
		wind, gust, uv := forecast.WindScale, forecast.WindGustMetersPerSecond, forecast.UVIndex
		hazard := weatherHazardDetail(model.WeatherStatus{WindScale: &wind, WindGustMetersPerSecond: &gust, UVIndex: &uv})
		badge := ""
		if strings.Contains(hazard, "强风") || strings.Contains(hazard, "阵风") {
			badge = "强风"
		}
		if strings.Contains(hazard, "紫外线") {
			if badge == "" {
				badge = "强紫外线"
			} else {
				badge += "/强紫外线"
			}
		}
		detail := "白天" + forecast.Condition
		if forecast.NightCondition != "" {
			detail += " · 夜间" + forecast.NightCondition
		}
		if dayRain := forecastProbability(forecast.PrecipitationProbability, forecast.PrecipitationMissing); dayRain != "" {
			detail += " · 白天降水" + dayRain
		}
		if nightRain := forecastProbability(forecast.NightPrecipitationProbability, !forecast.NightPrecipitationKnown); nightRain != "" {
			detail += " · 夜间降水" + nightRain
		}
		if forecast.PrecipitationMissing && !forecast.NightPrecipitationKnown {
			detail += " · 降水概率暂不可用"
		}
		if hazard != "" {
			detail += " · 预报" + hazard
		}
		if nightRisk {
			detail += " · 夜间风险优先展示：" + condition
		}
		for _, rainPeriod := range []struct {
			name   string
			amount *float64
		}{{"白天", forecast.PrecipitationAmount}, {"夜间", forecast.NightPrecipitationAmount}} {
			if rainPeriod.amount != nil && !invalidNumber(*rainPeriod.amount) && *rainPeriod.amount >= 0 {
				detail += " · " + rainPeriod.name + "预报降水量" + strconv.FormatFloat(*rainPeriod.amount, 'f', -1, 64) + "mm"
			}
		}
		days = append(days, WeatherDay{Date: date, Label: label, Icon: string(class), Condition: condition, High: weatherTemperature(forecast.TemperatureMax, weather.Units), Low: weatherTemperature(forecast.TemperatureMin, weather.Units), Rain: rain, NightRain: nightBadge, Hazard: badge, Detail: detail})
	}
	return days
}

func compactWeatherWarningTitle(value string) (string, bool) {
	title := strings.TrimSpace(value)
	if index := strings.LastIndex(title, "解除"); index >= 0 {
		summary := strings.TrimSpace(title[index+len("解除"):])
		replacer := strings.NewReplacer("红色", "", "橙色", "", "黄色", "", "蓝色", "", "紫色", "", "黑色", "")
		summary = strings.TrimSpace(replacer.Replace(summary))
		if summary != "" {
			return summary + "已解除", true
		}
		return "预警已解除", true
	}
	index, action := -1, ""
	for _, candidate := range []string{"发布", "更新"} {
		if found := strings.LastIndex(title, candidate); found > index {
			index, action = found, candidate
		}
	}
	if index >= 0 {
		summary := strings.TrimSpace(title[index+len(action):])
		if summary != "" {
			// Only compact updates whose suffix demonstrably retains a hazard.
			// Generic level-change clauses (including punctuation) keep the full
			// headline. Unknown hazards are conservatively left unshortened.
			if action == "发布" || completeUpdatedWarningTitle(summary) {
				return summary, false
			}
		}
	}
	return title, false
}

func completeUpdatedWarningTitle(title string) bool {
	index := strings.Index(title, "预警")
	if index < 0 {
		return false
	}
	prefix := title[:index]
	for _, hazard := range []string{"台风", "暴雨", "暴雪", "雷雨大风", "雷电", "大风", "高温", "寒潮", "沙尘", "冰雹", "霜冻", "大雾", "浓雾", "道路结冰", "干旱", "低温", "冰冻", "龙卷", "森林火险", "地质灾害", "山洪"} {
		if strings.Contains(prefix, hazard) {
			return true
		}
	}
	return false
}

func weatherWarningSummary(warnings []model.WeatherWarning) (string, string, *DetailPartList) {
	type displayedWarning struct {
		summary string
		rank    int
		tone    string
		color   string
	}
	active := make([]displayedWarning, 0, len(warnings))
	releasedSummary := ""
	for _, warning := range warnings {
		summary, released := compactWeatherWarningTitle(warning.Title)
		if summary == "" {
			continue
		}
		if released {
			if releasedSummary == "" {
				releasedSummary = summary
			}
			continue
		}
		active = append(active, displayedWarning{summary, weatherWarningRank(warning), weatherWarningTone(warning), weatherWarningColor(warning)})
	}
	if len(active) > 0 {
		sort.SliceStable(active, func(i, j int) bool { return active[i].rank > active[j].rank })
		summaries := make([]string, 0, len(active))
		parts := DetailPartList{}
		for index, warning := range active {
			if index > 0 {
				parts = append(parts, DetailPart{Text: "\n"})
			}
			summaries = append(summaries, warning.summary)
			parts = append(parts, DetailPart{Text: warning.summary, Color: warning.color})
		}
		return strings.Join(summaries, "\n"), active[0].tone, &parts
	}
	return releasedSummary, "active", nil
}

// Keep the legacy plain detail intact, including stale notices and hazard suffixes.
func decorateWeatherWarningParts(detail string, warnings *DetailPartList) *DetailPartList {
	if warnings == nil {
		return nil
	}
	var summary strings.Builder
	for _, part := range *warnings {
		summary.WriteString(part.Text)
	}
	start := strings.Index(detail, summary.String())
	if start < 0 {
		return nil
	}
	parts := make(DetailPartList, 0, len(*warnings)+2)
	if start > 0 {
		parts = append(parts, DetailPart{Text: detail[:start]})
	}
	parts = append(parts, (*warnings)...)
	if end := start + summary.Len(); end < len(detail) {
		parts = append(parts, DetailPart{Text: detail[end:]})
	}
	return &parts
}

func weatherWarningColor(warning model.WeatherWarning) string {
	color := strings.ToLower(strings.TrimSpace(warning.Color))
	switch color {
	case "red", "orange", "yellow", "blue", "purple", "black":
		return color
	}
	// Missing/unknown colors retain a severity-based emphasis without accepting CSS.
	switch strings.ToLower(strings.TrimSpace(warning.Severity)) {
	case "extreme":
		return "red"
	case "severe":
		return "orange"
	case "moderate":
		return "yellow"
	case "minor":
		return "blue"
	}
	return ""
}

func weatherWarningRank(warning model.WeatherWarning) int {
	color := strings.ToLower(strings.TrimSpace(warning.Color))
	severity := strings.ToLower(strings.TrimSpace(warning.Severity))
	rank := 1
	switch color {
	case "red", "purple", "black":
		rank = 4
	case "orange":
		rank = 3
	case "yellow":
		rank = 2
	}
	switch severity {
	case "extreme":
		return 4
	case "severe":
		if rank < 3 {
			return 3
		}
	case "moderate":
		if rank < 2 {
			return 2
		}
	}
	return rank
}

func nonEmptyStrings(values ...string) []string {
	result := make([]string, 0, len(values))
	for _, value := range values {
		if value = strings.TrimSpace(value); value != "" {
			result = append(result, value)
		}
	}
	return result
}

func weatherIcon(code string) string {
	if code = strings.TrimSpace(code); code == "150" || code == "152" {
		return "weather-moon"
	}
	return string(classifyWeather(code))
}

func compactRainSummary(value string) string {
	summary := strings.TrimSpace(value)
	switch summary {
	case "未来两小时无降水", "未来2小时无降水", "两小时无明显降雨":
		return "未来2小时无明显降雨"
	default:
		return summary
	}
}

func weatherWarningTone(warning model.WeatherWarning) string {
	color := strings.ToLower(warning.Color)
	severity := strings.ToLower(warning.Severity)
	if color == "red" || color == "orange" || color == "purple" || color == "black" || severity == "severe" || severity == "extreme" {
		return "bad"
	}
	return "warn"
}

type rankedActivity struct {
	index    int
	rank     int
	activity Activity
}

func alertActivities(module model.Module[[]model.AlertStatus], limit int) []Activity {
	if module.Stale || module.Error != "" {
		return []Activity{{ID: "alerts-unavailable", Icon: "alert", Tone: "bad", Title: "NAS 告警", Value: "不可用"}}
	}
	if limit <= 0 {
		limit = 2
	}
	ranked := make([]rankedActivity, 0, len(module.Data))
	for index, alert := range module.Data {
		level := strings.ToLower(alert.Level)
		rank, tone := alertSeverity(level)
		if rank == 0 {
			continue
		}
		title := alert.Title
		if title == "" {
			title = "告警"
		}
		ranked = append(ranked, rankedActivity{index: index, rank: rank, activity: Activity{
			ID: "alert:" + firstNonEmpty(alert.ID, alert.Title, strconv.Itoa(index)), Icon: "alert", Tone: tone,
			Title: title, Detail: alert.Message,
		}})
	}
	sort.SliceStable(ranked, func(i, j int) bool {
		if ranked[i].rank == ranked[j].rank {
			return ranked[i].index < ranked[j].index
		}
		return ranked[i].rank > ranked[j].rank
	})
	if len(ranked) > limit {
		ranked = ranked[:limit]
	}
	activities := make([]Activity, len(ranked))
	for index := range ranked {
		activities[index] = ranked[index].activity
	}
	return activities
}

func alertSeverity(level string) (int, string) {
	switch level {
	case "critical":
		return 4, "bad"
	case "error", "faulted":
		return 3, "bad"
	case "warning", "degraded":
		return 2, "warn"
	default:
		return 0, ""
	}
}

func appHealthActivities(module model.Module[[]model.AppStatus]) []Activity {
	if module.Stale || module.Error != "" {
		return []Activity{{ID: "apps-unavailable", Icon: "app", Tone: "bad", Title: "应用", Value: "不可用"}}
	}
	activities := make([]Activity, 0)
	for index, app := range module.Data {
		state := strings.ToUpper(app.State)
		if normalAppStates[state] {
			continue
		}
		if state == "" {
			state = dash
		}
		tone := "neutral"
		if failedAppStates[state] {
			tone = "bad"
		}
		activities = append(activities, Activity{
			ID: "app:" + firstNonEmpty(app.ID, app.Name, strconv.Itoa(index)), Icon: "app", Tone: tone,
			Title: firstNonEmpty(app.Name, app.ID, "应用"), Value: state,
		})
	}
	return activities
}

func appUpdatesActivity(module model.Module[[]model.AppStatus]) (Activity, bool) {
	if module.Stale || module.Error != "" {
		return Activity{ID: "updates-unavailable", Icon: "updates", Tone: "bad", Title: "应用更新", Value: "不可用"}, true
	}
	count := 0
	for _, app := range module.Data {
		if app.UpdateAvailable {
			count++
		}
	}
	if count == 0 {
		return Activity{}, false
	}
	return Activity{ID: "updates", Icon: "updates", Tone: "active", Title: "应用更新", Value: strconv.Itoa(count)}, true
}

func fanActivity(module model.Module[model.FanStatus], now time.Time) (Activity, bool) {
	fan := module.Data
	if !fan.Enabled {
		return Activity{}, false
	}
	// Only confirmed reports count. A stalled collector must remain visible.
	if !module.Stale && module.Error == "" && fan.State == "unavailable" &&
		!fan.UnavailableSince.IsZero() && module.UpdatedAt.Sub(fan.UnavailableSince) >= 5*time.Minute {
		return Activity{}, false
	}
	title := firstNonEmpty(fan.Name, "风扇")
	if module.Stale || module.Error != "" || !fan.Available || (fan.State != "on" && fan.State != "off") {
		return Activity{ID: "fan", Icon: "fan", Tone: "bad", Title: title, Value: "不可用"}, true
	}
	if fan.State == "off" {
		return Activity{}, false
	}

	elapsed := time.Duration(-1)
	if fan.OnSince != nil && !now.IsZero() {
		elapsed = now.Sub(*fan.OnSince)
	}
	warning := elapsed >= 0 && fan.RemindAfterSeconds > 0 && elapsed >= time.Duration(fan.RemindAfterSeconds)*time.Second
	tone := "active"
	if warning {
		tone = "warn"
	}
	details := make([]string, 0, 2)
	if fan.Percentage != nil {
		details = append(details, strconv.Itoa(int(math.Round(*fan.Percentage)))+"%")
	}
	if fan.PresetMode != "" {
		details = append(details, fan.PresetMode)
	}
	value := strings.Join(details, " · ")
	if value == "" {
		value = "开启"
	}
	return Activity{ID: "fan", Icon: "fan", Tone: tone, Title: title, Value: value}, true
}

func effectiveNow(snapshot model.Snapshot, supplied time.Time) time.Time {
	if !supplied.IsZero() {
		return supplied
	}
	if !snapshot.ServerTime.IsZero() {
		return snapshot.ServerTime
	}
	return time.Now()
}

func compactNumber(value float64) string {
	return strings.TrimSuffix(strconv.FormatFloat(value, 'f', 1, 64), ".0")
}

func formatElapsed(elapsed time.Duration) string {
	if elapsed < 0 {
		return ""
	}
	minutes := int(elapsed / time.Minute)
	hours := minutes / 60
	remaining := minutes % 60
	if hours > 0 {
		value := strconv.Itoa(hours) + "小时"
		if remaining > 0 {
			value += strconv.Itoa(remaining) + "分"
		}
		return value
	}
	return strconv.Itoa(minutes) + "分钟"
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if value != "" {
			return value
		}
	}
	return ""
}
