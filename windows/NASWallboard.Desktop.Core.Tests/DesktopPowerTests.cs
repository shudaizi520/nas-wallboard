using NASWallboard.Desktop.Core;

namespace NASWallboard.Desktop.Core.Tests;

[TestClass]
public sealed class DesktopPowerTests
{
    [TestMethod]
    public void ResumeRequiresEveryPauseReasonToClear()
    {
        var state = new DesktopPower();
        Assert.IsTrue(state.Set(PauseReason.Locked, true));
        Assert.IsFalse(state.Set(PauseReason.DisplayOff, true));
        Assert.IsFalse(state.Set(PauseReason.Suspended, true));
        Assert.IsFalse(state.Set(PauseReason.Suspended, false));
        Assert.IsFalse(state.Set(PauseReason.Locked, false));
        Assert.IsTrue(state.Paused);
        Assert.IsTrue(state.Set(PauseReason.DisplayOff, false));
        Assert.IsFalse(state.Set(PauseReason.DisplayOff, false));
        Assert.IsFalse(state.Paused);
    }

    [TestMethod]
    public void TrayAcceptsOnlyAReleaseAndBoolean()
    {
        Assert.IsTrue(BrowserMessage.TryParse("""{"type":"client-update","version":"v1.2.3","available":true}""", out var command));
        Assert.AreEqual(new ClientUpdateCommand("v1.2.3", true), command);
        Assert.IsFalse(BrowserMessage.TryParse("""{"type":"client-update","version":"bad","available":true}""", out _));
        Assert.IsFalse(BrowserMessage.TryParse("""{"type":"client-update","version":"v1.2.3","available":"true"}""", out _));
    }
}
