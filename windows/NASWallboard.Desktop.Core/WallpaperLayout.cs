namespace NASWallboard.Desktop.Core;

// Coordinates are physical pixels in the virtual desktop, including negative monitor origins.
public enum WallpaperPosition { Center, Tile, Stretch, Fit, Fill, Span }

public static class WallpaperLayout
{
    public static ScreenRect Destination(ScreenRect screen, int width, int height, WallpaperPosition position)
    {
        if (position == WallpaperPosition.Stretch) return screen;
        if (position == WallpaperPosition.Tile) return new ScreenRect(screen.X, screen.Y, width, height);
        double sx = (double)screen.Width / width, sy = (double)screen.Height / height;
        var scale = position switch
        {
            WallpaperPosition.Center => 1,
            WallpaperPosition.Fit => Math.Min(sx, sy),
            _ => Math.Max(sx, sy),
        };
        int w = Math.Max(1, (int)Math.Round(width * scale)), h = Math.Max(1, (int)Math.Round(height * scale));
        return new ScreenRect(screen.X + (screen.Width - w) / 2, screen.Y + (screen.Height - h) / 2, w, h);
    }

    public static int Sample(int pixel, int origin, int size, int samples, bool tile)
    {
        int offset = pixel - origin;
        if (tile) offset = (offset % size + size) % size;
        return offset < 0 || offset >= size ? -1 : (int)((long)offset * samples / size);
    }
}
