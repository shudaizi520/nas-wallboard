namespace NASWallboard.Desktop.Core;

// Keep coarse and 40 x 72 grids for older pages alongside the 160 x 288 glass grid.
public sealed class WallpaperSamples
{
    public const int Columns = 10, Rows = 18, Scale = 4, FineScale = 16;
    public int[] Colors { get; } = new int[Columns * Rows];
    public int[] Detail { get; } = new int[Columns * Rows * Scale * Scale];
    public int[] FineDetail { get; } = new int[Columns * Rows * FineScale * FineScale];

    public static WallpaperSamples Read(ScreenRect window, Func<int, int, int> sample)
    {
        var result = new WallpaperSamples();
        const int width = Columns * FineScale, height = Rows * FineScale;
        const int group = FineScale / Scale;
        for (int i = 0; i < result.Colors.Length; i++)
        {
            int red = 0, green = 0, blue = 0;
            for (int v = 0; v < Scale; v++)
            for (int u = 0; u < Scale; u++)
            {
                int detailX = i % Columns * Scale + u, detailY = i / Columns * Scale + v;
                int r = 0, g = 0, b = 0;
                for (int dy = 0; dy < group; dy++)
                for (int dx = 0; dx < group; dx++)
                {
                    int x = detailX * group + dx, y = detailY * group + dy;
                    int rgb = sample(window.X + (int)((x + .5) * window.Width / width),
                                     window.Y + (int)((y + .5) * window.Height / height)) & 0xffffff;
                    result.FineDetail[y * width + x] = rgb;
                    r += rgb >> 16;
                    g += rgb >> 8 & 255;
                    b += rgb & 255;
                }
                const int detailCount = group * group;
                result.Detail[detailY * Columns * Scale + detailX] =
                    (r / detailCount << 16) | (g / detailCount << 8) | b / detailCount;
                red += r;
                green += g;
                blue += b;
            }
            const int count = FineScale * FineScale;
            result.Colors[i] = (red / count << 16) | (green / count << 8) | blue / count;
        }
        return result;
    }
}
