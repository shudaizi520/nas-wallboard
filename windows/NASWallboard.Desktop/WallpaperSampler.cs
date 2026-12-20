using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using NASWallboard.Desktop.Core;

namespace NASWallboard.Desktop;

// Access only the wallpaper chosen by Windows. Never capture windows, icons or the desktop.
internal sealed class WallpaperSampler
{
    // Read-only subset in the Windows SDK IDesktopWallpaper vtable order.
    [ComImport, Guid("B92B56A9-8B55-4E14-9A89-0199BBB6F93B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IDesktopWallpaper
    {
        void ReservedSetWallpaper();
        void GetWallpaper([MarshalAs(UnmanagedType.LPWStr)] string id, [MarshalAs(UnmanagedType.LPWStr)] out string path);
        void GetMonitorDevicePathAt(uint index, [MarshalAs(UnmanagedType.LPWStr)] out string id);
        void GetMonitorDevicePathCount(out uint count);
        void GetMonitorRECT([MarshalAs(UnmanagedType.LPWStr)] string id, out Rect rect);
        void ReservedSetBackgroundColor();
        void GetBackgroundColor(out int color);
        void ReservedSetPosition();
        void GetPosition(out WallpaperPosition position);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }

    private sealed record Source(string Path, long Modified, ScreenRect Area, WallpaperPosition Position, int Background);
    private Source? cached;
    private ScreenRect destination;
    private Color[,]? thumbnail;

    private static Source Identify(ScreenRect monitor, ScreenRect desktop)
    {
        var type = Type.GetTypeFromCLSID(new Guid("C2CF3110-460E-4FC1-B9D0-8A1C0C9CC4BD"), true)!;
        var shell = (IDesktopWallpaper)Activator.CreateInstance(type)!;
        try
        {
            shell.GetMonitorDevicePathCount(out var count);
            shell.GetBackgroundColor(out var background);
            shell.GetPosition(out var position);
            for (uint i = 0; i < count; i++)
            {
                shell.GetMonitorDevicePathAt(i, out var id);
                shell.GetMonitorRECT(id, out var rect);
                if (rect.Left != monitor.X || rect.Top != monitor.Y || rect.Right != monitor.Right || rect.Bottom != monitor.Bottom) continue;
                shell.GetWallpaper(id, out var path);
                path ??= "";
                if (path.Length > 0 && (!Path.IsPathFullyQualified(path) || path.StartsWith(@"\\", StringComparison.Ordinal)))
                    throw new IOException("Unsupported wallpaper location");
                var area = position == WallpaperPosition.Span ? desktop : monitor;
                return new Source(path, path.Length > 0 ? File.GetLastWriteTimeUtc(path).Ticks : 0, area, position, background);
            }
            throw new InvalidOperationException("Monitor unavailable");
        }
        finally { Marshal.ReleaseComObject(shell); }
    }

    private void Load(Source source)
    {
        Color[,]? next = null;
        if (source.Path.Length > 0)
        {
            using var stream = new FileStream(source.Path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var image = Image.FromStream(stream);
            if ((long)image.Width * image.Height > 100_000_000) throw new IOException("Wallpaper too large");
            destination = WallpaperLayout.Destination(source.Area, image.Width, image.Height, source.Position);
            using var small = new Bitmap(Math.Clamp(destination.Width / 8, 1, 640), Math.Clamp(destination.Height / 8, 1, 640));
            using (var g = Graphics.FromImage(small))
            {
                g.Clear(ColorTranslator.FromWin32(source.Background));
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.DrawImage(image, 0, 0, small.Width, small.Height);
            }
            next = new Color[small.Width, small.Height];
            for (int y = 0; y < small.Height; y++)
                for (int x = 0; x < small.Width; x++) next[x, y] = small.GetPixel(x, y);
        }
        thumbnail = next;
        cached = source;
    }

    // Serialized on the background worker. Only the widget region’s sampled colours reach the local WebView.
    internal WallpaperSamples Read(ScreenRect window, ScreenRect monitor, ScreenRect desktop, bool invalidate)
    {
        var source = Identify(monitor, desktop);
        if (invalidate || source != cached) Load(source);
        var paper = thumbnail;
        var solid = ColorTranslator.FromWin32(source.Background);
        bool tile = source.Position == WallpaperPosition.Tile;
        return WallpaperSamples.Read(window, (px, py) =>
        {
            if (paper is null) return solid.ToArgb();
            int x = WallpaperLayout.Sample(px, destination.X, destination.Width, paper.GetLength(0), tile);
            int y = WallpaperLayout.Sample(py, destination.Y, destination.Height, paper.GetLength(1), tile);
            return (x >= 0 && y >= 0 ? paper[x, y] : solid).ToArgb();
        });
    }
}
