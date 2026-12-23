using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Win32;
using NASWallboard.Desktop.Core;

namespace NASWallboard.Desktop;

internal sealed partial class DesktopForm
{
    private readonly WallpaperSampler wallpaper = new();
    private readonly System.Windows.Forms.Timer glassTimer = new();
    private bool sampling, invalidateWallpaper;
    private int wallpaperGeneration;
    private string? sentColors;

    private void StartWallpaper()
    {
        glassTimer.Tick += ReadWallpaper;
        SystemEvents.UserPreferenceChanged += WallpaperChanged;
        LocationChanged += (_, _) => ScheduleWallpaper();
        SizeChanged += (_, _) => ScheduleWallpaper();
    }

    private void WallpaperChanged(object sender, UserPreferenceChangedEventArgs e)
    {
        if (closing || !IsHandleCreated) return;
        if (InvokeRequired)
        {
            try { BeginInvoke(() => WallpaperChanged(sender, e)); }
            catch (InvalidOperationException) { /* Closing */ }
            return;
        }
        ScheduleWallpaper(e.Category == UserPreferenceCategory.Desktop);
    }

    private void ScheduleWallpaper(bool invalidate = false)
    {
        if (closing) return;
        wallpaperGeneration++;
        invalidateWallpaper |= invalidate;
        glassTimer.Stop();
        if (power.Paused || !browserReady || showingFallback || !initialPlacementComplete) return;
        glassTimer.Interval = 160;
        glassTimer.Start();
    }

    private async void ReadWallpaper(object? sender, EventArgs e)
    {
        glassTimer.Stop();
        if (sampling || closing || power.Paused || !browserReady || showingFallback) return;
        var generation = wallpaperGeneration;
        var window = CurrentBounds();
        static ScreenRect BoundsOf(Rectangle r) => new(r.X, r.Y, r.Width, r.Height);
        var monitor = BoundsOf(Screen.FromRectangle(new Rectangle(window.X, window.Y, window.Width, window.Height)).Bounds);
        var desktop = BoundsOf(SystemInformation.VirtualScreen);
        var invalidate = invalidateWallpaper;
        invalidateWallpaper = false;
        sampling = true;
        try
        {
            WallpaperSamples? samples;
            try { samples = await Task.Run(() => wallpaper.Read(window, monitor, desktop, invalidate)); }
            catch (Exception) { samples = null; } // Keep the readable fallback, never log local image paths.
            if (closing || power.Paused || generation != wallpaperGeneration || showingFallback || !browserReady ||
                !BrowserMessage.IsCurrentDashboardSource(browser.CoreWebView2.Source, currentDashboardUri)) return;
            var message = JsonSerializer.Serialize(new { type = "wallpaper", colors = samples?.Colors, detail = samples?.Detail, fineDetail = samples?.FineDetail });
            if (message == sentColors) return;
            browser.CoreWebView2.PostWebMessageAsJson(message);
            sentColors = message;
        }
        catch (Exception error) when (error is InvalidOperationException or COMException) { /* Browser is recovering */ }
        finally
        {
            sampling = false;
            if (!closing && !power.Paused && browserReady && !showingFallback)
            {
                // Also catch slideshow changes that do not generate a desktop notification.
                glassTimer.Interval = generation == wallpaperGeneration ? 60000 : 160;
                glassTimer.Start();
            }
        }
    }
}
