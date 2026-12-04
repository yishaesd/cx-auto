<#
  focus-chrome.ps1 —— 把指定标题的浏览器窗口拉到前台（Windows）

  为什么要这个：学习通播放器在标签页不可见（Chrome 被最小化、或被别的窗口完全挡住）
  时会立刻暂停，表现就是「视频一直不动、进度条原地」。auto.mjs 发现页面 hidden 时会
  调用本脚本，尽量把窗口恢复并置前。

  用法:
    .\tools\focus-chrome.ps1 -Title "军事理论"
    .\tools\focus-chrome.ps1            # 不带 -Title 时找任意 Chrome 窗口
#>
param(
  [string]$Title = ''
)

$src = @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public class WinFocus {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);

  public static List<string[]> List() {
    var res = new List<string[]>();
    EnumWindows((h, l) => {
      int len = GetWindowTextLength(h);
      if (len <= 0) return true;
      var sb = new StringBuilder(len + 2);
      GetWindowText(h, sb, sb.Capacity);
      res.Add(new string[] { h.ToString(), sb.ToString() });
      return true;
    }, IntPtr.Zero);
    return res;
  }
}
'@

if (-not ("WinFocus" -as [type])) { Add-Type -TypeDefinition $src }

$wins = [WinFocus]::List()
$hit = $null

if ($Title) {
  $hit = $wins | Where-Object { $_[1] -like "*$Title*" } | Select-Object -First 1
}
if (-not $hit) {
  # 退一步：找任意 Chrome / Edge 主窗口
  $hit = $wins | Where-Object { $_[1] -like '*Google Chrome*' -or $_[1] -like '*Microsoft Edge*' } |
         Where-Object { $_[1] -notlike '*IME*' } | Select-Object -First 1
}
if (-not $hit) {
  Write-Output 'not-found'
  exit 2
}

$h = [IntPtr][int64]$hit[0]
[WinFocus]::ShowWindow($h, 9) | Out-Null          # SW_RESTORE
[WinFocus]::ShowWindow($h, 3) | Out-Null          # SW_MAXIMIZE
[WinFocus]::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, 0x0001 -bor 0x0002) | Out-Null  # TOPMOST
[WinFocus]::SetWindowPos($h, [IntPtr](-2), 0, 0, 0, 0, 0x0001 -bor 0x0002) | Out-Null  # 取消 TOPMOST
[WinFocus]::BringWindowToTop($h) | Out-Null
[WinFocus]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 400

Write-Output ("focused " + $hit[1])
