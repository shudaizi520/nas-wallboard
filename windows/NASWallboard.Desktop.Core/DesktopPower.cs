namespace NASWallboard.Desktop.Core;

[Flags]
public enum PauseReason { None = 0, Locked = 1, DisplayOff = 2, Suspended = 4 }

public sealed class DesktopPower
{
    private PauseReason reasons;
    public bool Paused => reasons != PauseReason.None;

    public bool Set(PauseReason reason, bool active)
    {
        var before = Paused;
        reasons = active ? reasons | reason : reasons & ~reason;
        return before != Paused;
    }
}
