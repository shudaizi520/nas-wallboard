package dashboard

type View struct {
	Theme          string     `json:"theme"`
	Width          int        `json:"width"`
	ConnectionTone string     `json:"connection_tone"`
	DataStatus     string     `json:"data_status,omitempty"`
	Uptime         string     `json:"uptime,omitempty"`
	NASPower       string     `json:"nas_power,omitempty"`
	Metrics        []Metric   `json:"metrics"`
	Activities     []Activity `json:"activities"`
}

type Metric struct {
	ID    string `json:"id"`
	Icon  string `json:"icon"`
	Value string `json:"value"`
	Tone  string `json:"tone"`
}

type Playback struct {
	Kind     string `json:"kind"`
	Title    string `json:"title"`
	Creator  string `json:"creator,omitempty"`
	Cover    string `json:"cover,omitempty"`
	Paused   bool   `json:"paused"`
	Device   string `json:"device,omitempty"`
	Position int64  `json:"position"`
	Duration int64  `json:"duration"`
}

type Activity struct {
	Playback         *Playback            `json:"playback,omitempty"`
	LightPhase       string               `json:"light_phase,omitempty"`
	ID               string               `json:"id"`
	Icon             string               `json:"icon"`
	Tone             string               `json:"tone"`
	Title            string               `json:"title"`
	Value            string               `json:"value"`
	Detail           string               `json:"detail"`
	ValueTone        string               `json:"value_tone,omitempty"`
	DetailParts      *DetailPartList      `json:"detail_parts,omitempty"`
	Progress         *ProgressList        `json:"progress,omitempty"`
	ForecastDays     *WeatherDayList      `json:"forecast_days,omitempty"`
	ForecastHours    *WeatherHourList     `json:"forecast_hours,omitempty"`
	WeatherReminders *WeatherReminderList `json:"weather_reminders,omitempty"`
}

type WeatherReminderList []WeatherReminder

type WeatherReminder struct {
	Text        string          `json:"text"`
	Pinned      bool            `json:"pinned"`
	DetailParts *DetailPartList `json:"detail_parts,omitempty"`
}

type WeatherHourList []WeatherHour

type WeatherHour struct {
	LightPhase  string `json:"light_phase,omitempty"`
	At          string `json:"at"`
	Label       string `json:"label"`
	Icon        string `json:"icon"`
	Condition   string `json:"condition"`
	Temperature string `json:"temperature"`
	Rain        string `json:"rain"`
}

type WeatherDayList []WeatherDay

type WeatherDay struct {
	Date      string `json:"date"`
	Label     string `json:"label"`
	Icon      string `json:"icon"`
	Condition string `json:"condition"`
	High      string `json:"high"`
	Low       string `json:"low"`
	Rain      string `json:"rain"`
	NightRain string `json:"night_rain,omitempty"`
	Hazard    string `json:"hazard,omitempty"`
	Detail    string `json:"detail"`
}

type ProgressList []int

type DetailPart struct {
	Text  string `json:"text"`
	Color string `json:"color,omitempty"`
}

type DetailPartList []DetailPart
