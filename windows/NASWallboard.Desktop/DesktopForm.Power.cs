using System.Runtime.InteropServices;
using Microsoft.Win32;
using NASWallboard.Desktop.Core;

namespace NASWallboard.Desktop;

internal sealed partial class DesktopForm
{
    private static readonly Guid DisplayStatus = new("2B84C20E-AD23-4DDF-93DB-05FFBD7EFCA5");
    private readonly DesktopPower power = new();
    private nint displayRegistration;

    [DllImport("user32.dll")]
    private static extern nint RegisterPowerSettingNotification(nint window, in Guid setting, uint flags);

    [DllImport("user32.dll")]
    private static extern bool UnregisterPowerSettingNotification(nint registration);

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        displayRegistration = RegisterPowerSettingNotification(Handle, DisplayStatus, 0);
    }

    protected override void OnHandleDestroyed(EventArgs e)
    {
        if (displayRegistration != 0) UnregisterPowerSettingNotification(displayRegistration);
        displayRegistration = 0;
        base.OnHandleDestroyed(e);
    }

    protected override void WndProc(ref Message m)
    {
        const int PowerBroadcast = 0x218, SettingChanged = 0x8013;
        if (m.Msg == PowerBroadcast && m.WParam == SettingChanged && m.LParam != 0 &&
            Marshal.PtrToStructure<Guid>(m.LParam) == DisplayStatus && Marshal.ReadInt32(m.LParam, 16) == 4)
            SetPaused(PauseReason.DisplayOff, Marshal.ReadInt32(m.LParam, 20) == 0);
        base.WndProc(ref m);
    }

    private void PowerChanged(object sender, PowerModeChangedEventArgs e)
    {
        if (e.Mode is PowerModes.Suspend or PowerModes.Resume)
            SetPaused(PauseReason.Suspended, e.Mode == PowerModes.Suspend);
    }

    private void SessionChanged(object sender, SessionSwitchEventArgs e)
    {
        if (e.Reason is SessionSwitchReason.SessionLock or SessionSwitchReason.SessionUnlock)
            SetPaused(PauseReason.Locked, e.Reason == SessionSwitchReason.SessionLock);
    }

    private void SetPaused(PauseReason reason, bool active)
    {
        if (closing || !IsHandleCreated) return;
        if (InvokeRequired)
        {
            try { BeginInvoke(() => SetPaused(reason, active)); }
            catch (InvalidOperationException) { /* Window closed during notification. */ }
            return;
        }
        if (!power.Set(reason, active)) return;
        ScheduleWallpaper();
        if (power.Paused) dragTimer.Stop();
        else if (!settings.Locked) dragTimer.Start();
        UpdateRecoveryTimer();
        if (!power.Paused && showingFallback) RefreshDashboard();
        else SendPowerState();
    }

    private void SendPowerState()
    {
        if (!browserReady || showingFallback || closing) return;
        try
        {
            browser.CoreWebView2.PostWebMessageAsJson(power.Paused
                ? """{"type":"power","paused":true}"""
                : """{"type":"power","paused":false}""");
        }
        catch (Exception error) when (error is InvalidOperationException or COMException)
        {
            StartupLog.Report(error);
        }
    }
}
