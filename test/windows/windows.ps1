# Counts the windows that appear while the tests run: a black window that
# flashes up for a moment would be one. Ends when the file named $Until is there.
param([string]$Until)
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Seen {
  delegate bool Each(IntPtr window, IntPtr more);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each each, IntPtr more);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  public static HashSet<long> Now() {
    var all = new HashSet<long>();
    EnumWindows((window, more) => { if (IsWindowVisible(window)) all.Add(window.ToInt64()); return true; }, IntPtr.Zero);
    return all;
  }
}
'@
$before = [Seen]::Now(); $new = 0
'ready'
while (-not (Test-Path -LiteralPath $Until)) {
  foreach ($window in [Seen]::Now()) { if ($before.Add($window)) { $new++ } }
  Start-Sleep -Milliseconds 10
}
"new $new"
