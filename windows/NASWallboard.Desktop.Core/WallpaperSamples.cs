namespace NASWallboard.Desktop.Core;

// Retain the existing 4 x 4 sub-samples per cell in row order for the glass rim.
// The 10 x 18 averages keep older pages and text polarity unchanged.
public sealed class WallpaperSamples
{
    public const int Columns = 10, Rows = 18, Scale = 4;
    public int[] Colors { get; } = new int[Columns * Rows];
    public int[] Detail { get; } = new int[Columns * Rows * Scale * Scale];

    public static WallpaperSamples Read(ScreenRect window, Func<int, int, int> sample)
    {
        var result = new WallpaperSamples();
        const int width = Columns * Scale, height = Rows * Scale;
        for (int i = 0; i < result.Colors.Length; i++)
        {
            int red = 0, green = 0, blue = 0;
            for (int v = 0; v < Scale; v++)
            for (int u = 0; u < Scale; u++)
            {
                int x = i % Columns * Scale + u, y = i / Columns * Scale + v;
                int rgb = sample(window.X + (int)((x + .5) * window.Width / width),
                                 window.Y + (int)((y + .5) * window.Height / height)) & 0xffffff;
                result.Detail[y * width + x] = rgb;
                red += rgb >> 16;
                green += rgb >> 8 & 255;
                blue += rgb & 255;
            }
            const int count = Scale * Scale;
            result.Colors[i] = (red / count << 16) | (green / count << 8) | blue / count;
        }
        return result;
    }
}
