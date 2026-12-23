namespace NASWallboard.Desktop.Core.Tests;

[TestClass]
public sealed class WallpaperLayoutTests
{
    private static readonly ScreenRect Left = new(-1920, 0, 1920, 1080);

    [TestMethod]
    public void FillCropsAndFitKeepsLetterboxingOnSecondaryDisplay()
    {
        Assert.AreEqual(new ScreenRect(-1920, -420, 1920, 1920),
            WallpaperLayout.Destination(Left, 800, 800, WallpaperPosition.Fill));
        var fit = WallpaperLayout.Destination(Left, 800, 800, WallpaperPosition.Fit);
        Assert.AreEqual(new ScreenRect(-1500, 0, 1080, 1080), fit);
        Assert.AreEqual(-1, WallpaperLayout.Sample(-1501, fit.X, fit.Width, 100, false));
        Assert.AreEqual(50, WallpaperLayout.Sample(-960, fit.X, fit.Width, 100, false));
        Assert.AreEqual(-1, WallpaperLayout.Sample(-420, fit.X, fit.Width, 100, false));
    }

    [TestMethod]
    public void CenterTileStretchAndSpanUsePhysicalCoordinates()
    {
        Assert.AreEqual(new ScreenRect(-1360, 240, 800, 600),
            WallpaperLayout.Destination(Left, 800, 600, WallpaperPosition.Center));
        Assert.AreEqual(Left, WallpaperLayout.Destination(Left, 800, 600, WallpaperPosition.Stretch));
        Assert.AreEqual(99, WallpaperLayout.Sample(-1, 0, 800, 100, true));
        Assert.AreEqual(0, WallpaperLayout.Sample(800, 0, 800, 100, true));
        var span = WallpaperLayout.Destination(new ScreenRect(-1920, 0, 3840, 1080), 1920, 1080, WallpaperPosition.Span);
        Assert.AreEqual(new ScreenRect(-1920, -540, 3840, 2160), span);
    }

    [TestMethod]
    public void GlassDetailUsesRowOrderAndPreservesLegacyCellAverages()
    {
        int calls = 0;
        var grid = WallpaperSamples.Read(new ScreenRect(-400, 20, 400, 720), (x, y) =>
        {
            calls++;
            int column = (x + 400) / 10, row = (y - 20) / 10;
            return unchecked((int)0xff000000) | (column << 16) | (row << 8) | 0x83;
        });
        Assert.AreEqual(46080, calls);
        Assert.AreEqual(2880, grid.Detail.Length);
        Assert.AreEqual(46080, grid.FineDetail.Length);
        Assert.AreEqual(0x000083, grid.FineDetail[0]);
        Assert.AreEqual(0x270083, grid.FineDetail[159]);
        Assert.AreEqual(0x274783, grid.FineDetail[^1]);
        Assert.AreEqual(180, grid.Colors.Length);
        Assert.AreEqual(0x000083, grid.Detail[0]);
        Assert.AreEqual(0x270083, grid.Detail[39]);
        Assert.AreEqual(0x000183, grid.Detail[40]);
        Assert.AreEqual(0x274783, grid.Detail[^1]);
        Assert.AreEqual(0x010183, grid.Colors[0]);
        Assert.AreEqual(0x254583, grid.Colors[^1]);
    }
}
