# Installs the app and operates its window with real mouse and keyboard input, against smoke-server.mjs.
# Usage: pwsh smoke-windows.ps1 <setup.exe> <folder for the log and screenshots>
param([string]$Setup, [string]$Out)
$ErrorActionPreference = 'Stop'
$Out = (New-Item -ItemType Directory -Force $Out).FullName
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Win {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr window, ref Point point);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr window, int x, int y, int width, int height, bool repaint);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int command);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr window);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, int x, int y, uint data, UIntPtr extra);
}
'@
[void][Win]::SetProcessDPIAware()
$screen = [System.Windows.Forms.Screen]::PrimaryScreen
$failed = 0

function Check($name, $ok, $detail) {
  if (-not $ok) { $script:failed++ }
  Write-Host ('{0}  {1}  {2}' -f ($ok ? 'PASS' : 'FAIL'), $name, $detail)
}
function Save-Screen($name) {
  $bitmap = [System.Drawing.Bitmap]::new($screen.Bounds.Width, $screen.Bounds.Height)
  [System.Drawing.Graphics]::FromImage($bitmap).CopyFromScreen(0, 0, 0, 0, $bitmap.Size)
  $bitmap.Save("$Out/$name.png")
}
# Positions are measured from the top left corner of the window's content.
function Get-Origin { $point = [Win+Point]::new(); [void][Win]::ClientToScreen($window, [ref]$point); $point }
function Get-Size { $rect = [Win+Rect]::new(); [void][Win]::GetClientRect($window, [ref]$rect); $rect }
function Get-Frame { $rect = [Win+Rect]::new(); [void][Win]::GetWindowRect($window, [ref]$rect); $rect }
function Format-Frame($rect) { "$($rect.Left),$($rect.Top) $($rect.Right - $rect.Left)x$($rect.Bottom - $rect.Top)" }
function Test-Stripe($x, $y) {
  $origin = Get-Origin
  $bitmap = [System.Drawing.Bitmap]::new(1, 1)
  [System.Drawing.Graphics]::FromImage($bitmap).CopyFromScreen($origin.X + $x, $origin.Y + $y, 0, 0, $bitmap.Size)
  $color = $bitmap.GetPixel(0, 0)
  ($color.R -gt 180 -and $color.B -lt 60) -or ($color.B -gt 180 -and $color.R -lt 60)
}
function Move-Mouse($x, $y) {
  $toX = [int]($x * 65535 / ($screen.Bounds.Width - 1))
  $toY = [int]($y * 65535 / ($screen.Bounds.Height - 1))
  [Win]::mouse_event(0x8001, $toX, $toY, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 25
}
function Set-Button($flag) { [Win]::mouse_event($flag, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40 }
function Invoke-Click($x, $y, $count = 1) {
  $origin = Get-Origin
  Move-Mouse ($origin.X + $x) ($origin.Y + $y)
  1..$count | ForEach-Object { Set-Button 2; Set-Button 4 }
  Start-Sleep -Milliseconds 700
}
function Invoke-Drag($fromX, $fromY, $dx, $dy) {
  Move-Mouse $fromX $fromY
  Set-Button 2
  Start-Sleep -Milliseconds 200
  1..10 | ForEach-Object { Move-Mouse ($fromX + $dx * $_ / 10) ($fromY + $dy * $_ / 10) }
  Set-Button 4
  Start-Sleep -Milliseconds 500
}
function Send-Keys($keys) {
  [System.Windows.Forms.SendKeys]::SendWait($keys)
  Start-Sleep -Milliseconds 700
}
function Wait-For([scriptblock]$condition, $seconds = 10) {
  foreach ($attempt in 1..($seconds * 5)) {
    if (& $condition) { return $true }
    Start-Sleep -Milliseconds 200
  }
  $false
}
function Start-Server($log) {
  Start-Process node -PassThru -NoNewWindow -RedirectStandardOutput "$Out/$log" -ArgumentList @(
    "`"$PSScriptRoot/smoke-server.mjs`"", "`"$env:APPDATA/io.github.jasonzzx.pikachat.remote/config.json`"")
}
function Test-Log($line, $times = 1, $seconds = 10) {
  Wait-For { @(Get-Content "$Out/server*.log" | Where-Object { $_ -eq $line }).Count -ge $times } $seconds
}
# The links of the app's notifications. Only Windows PowerShell can ask for them.
function Get-ToastLinks {
  powershell.exe -NoProfile -Command {
    [void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
    [Windows.UI.Notifications.ToastNotificationManager]::History.GetHistory('io.github.jasonzzx.pikachat.remote') |
      ForEach-Object { $_.Content.DocumentElement.GetAttribute('launch') }
  }
}
function Test-Front { Wait-For { [Win]::IsWindowVisible($window) -and [Win]::GetForegroundWindow() -eq $window } }
function Test-Hidden { Wait-For { -not [Win]::IsWindowVisible($window) } }
# As long as the app waits for a server: the first page of a server can take more than ten seconds on these machines.
function Test-Title($title) { Wait-For { $app.Refresh(); $app.MainWindowTitle -eq $title } 30 }
function Test-DevTools { [bool](Get-Process msedgewebview2 | Where-Object MainWindowTitle -Like 'DevTools*') }
function Get-PageWidth {
  [int](Get-Content "$Out/server*.log" | Select-String '^size (\d+)x' | Select-Object -Last 1).Matches.Groups[1].Value
}

# Otherwise its welcome page covers the app after signing in.
New-Item -Force 'HKLM:/SOFTWARE/Policies/Microsoft/Edge' | Set-ItemProperty -Name HideFirstRunExperience -Value 1

$server = Start-Server 'server.log'
Start-Process $Setup -ArgumentList '/S' -Wait
$exe = "$env:LOCALAPPDATA/Pika Chat Remote/pika-chat-remote.exe"
$app = Start-Process $exe -PassThru
$deadline = (Get-Date).AddSeconds(60)
while (-not $app.MainWindowTitle.StartsWith('Smoke') -and (Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 250
  $app.Refresh()
}
Check 'connects to the last server' $app.MainWindowTitle.StartsWith('Smoke') $app.MainWindowTitle
$window = $app.MainWindowHandle
[void][Win]::MoveWindow($window, 60, 40, 800, 560, $true)
[void][Win]::SetForegroundWindow($window)
Start-Sleep -Milliseconds 800
Save-Screen '1-connected'
Check 'shows the server page' (Test-Stripe 500 300)
Send-Keys 'd'
Check 'the keyboard is in the page from the start' (Test-Log 'key d')

Invoke-Click 100 69
Save-Screen '2-menu'
Check 'opens the server menu' (-not (Test-Stripe 40 100))
Check 'the menu lets the page show through' (Test-Stripe 500 300)
Invoke-Click 500 300
Check 'a click outside closes the menu' (Test-Stripe 40 100)
Invoke-Click 100 69
Send-Keys '{ESC}'
Check 'Escape closes the menu' (Test-Stripe 40 100)
Send-Keys 'a'
Check 'the keyboard is back in the page after the menu' (Test-Log 'key a')

Invoke-Click 100 69
Send-Keys '{UP}{ENTER}'
Start-Sleep -Milliseconds 500
Save-Screen '3-list'
Check 'the server list covers the page' (-not (Test-Stripe 500 300))
Send-Keys '{TAB 12}g'
Check 'Tab does not take the keyboard to the covered page' ((Get-Content "$Out/server.log") -notcontains 'key g')
Send-Keys '{ESC}'
Save-Screen '4-returned'
Check 'returns to the page' (Test-Stripe 500 300)
Send-Keys 'b'
Check 'the keyboard is back in the page after the list' (Test-Log 'key b')
Check 'the page was loaded once, with its bridge' (
  @(Get-Content "$Out/server.log" | Where-Object { $_ -eq 'loaded with bridge: object' }).Count -eq 1)

$before = Get-Frame
$origin = Get-Origin
Invoke-Drag ($origin.X + 350) ($origin.Y + 17) 60 40
$after = Get-Frame
Check 'dragging the title bar moves the window' (
  [math]::Abs($after.Left - $before.Left - 60) -le 8 -and [math]::Abs($after.Top - $before.Top - 40) -le 8
) "$(Format-Frame $before) -> $(Format-Frame $after)"

# Left, right and bottom are resized by the invisible border outside the content, the top by a strip inside it.
$edges = [ordered]@{
  left = -1, 0; right = 1, 0; top = 0, -1; bottom = 0, 1
  'top left' = -1, -1; 'top right' = 1, -1; 'bottom left' = -1, 1; 'bottom right' = 1, 1
}
foreach ($edge in $edges.GetEnumerator()) {
  $x, $y = $edge.Value
  $before = Get-Frame
  $fromX = $x -lt 0 ? $before.Left + 3 : $x -gt 0 ? $before.Right - 4 : ($before.Left + $before.Right) / 2
  $fromY = $y -lt 0 ? $before.Top + 2 : $y -gt 0 ? $before.Bottom - 4 : ($before.Top + $before.Bottom) / 2
  Invoke-Drag $fromX $fromY ($x * 20) ($y * 20)
  $after = Get-Frame
  $wider = ($after.Right - $after.Left) - ($before.Right - $before.Left)
  $taller = ($after.Bottom - $after.Top) - ($before.Bottom - $before.Top)
  Check "resizes by the $($edge.Key)" (
    [math]::Abs($wider - 20 * [math]::Abs($x)) -le 6 -and [math]::Abs($taller - 20 * [math]::Abs($y)) -le 6
  ) "$(Format-Frame $before) -> $(Format-Frame $after)"
}
Save-Screen '5-resized'

$before = Format-Frame (Get-Frame)
Invoke-Click 350 17 2
Save-Screen '6-maximized'
$size = Get-Size
Check 'a double click maximizes' ([Win]::IsZoomed($window)) "content $($size.Right)x$($size.Bottom), room $($screen.WorkingArea.Width)x$($screen.WorkingArea.Height)"
Check 'the page fills the maximized window' (Test-Stripe ($size.Right - 10) ($size.Bottom - 10))
Invoke-Click 350 17 2
Check 'a double click restores' (-not [Win]::IsZoomed($window) -and (Format-Frame (Get-Frame)) -eq $before) (Format-Frame (Get-Frame))
Invoke-Click 350 17
Check 'a single click moves nothing' ((Format-Frame (Get-Frame)) -eq $before) (Format-Frame (Get-Frame))
Send-Keys 'e'
Check 'the keyboard stays in the page after a click on the title bar' (Test-Log 'key e')

Invoke-Click ((Get-Size).Right - 65) 17
Check 'the maximize button works' ([Win]::IsZoomed($window))
Invoke-Click ((Get-Size).Right - 65) 17
Check 'the restore button works' (-not [Win]::IsZoomed($window))
Send-Keys 'f'
Check 'the keyboard is back in the page after the window buttons' (Test-Log 'key f')
Invoke-Click ((Get-Size).Right - 109) 17
Check 'the minimize button works' ([Win]::IsIconic($window))
[void][Win]::ShowWindow($window, 9)
[void][Win]::SetForegroundWindow($window)
Start-Sleep -Milliseconds 800
Save-Screen '7-restored'
Check 'the page is back after minimizing' (Test-Stripe 500 300)
Check 'minimizing keeps the layout of the page' (-not (Select-String -Quiet 'size \d+x65535' "$Out/server.log"))
Send-Keys 'c'
Check 'the keyboard is back in the page after minimizing' (Test-Log 'key c')

# The digits make the page try things, see smoke-server.mjs.
Check 'a new server gets the theme before its first page' (Test-Log 'GET / pika_theme')
Send-Keys '1'
Check 'an attachment is fetched with the cookies of the page' (Test-Log 'GET /api/files/1 pika_theme session')
Check 'an attachment opens' (Wait-For { Get-Process | Where-Object MainWindowTitle -Like '*报告*' })
Save-Screen '8-attachment'
$mark = Get-Content "$env:LOCALAPPDATA/io.github.jasonzzx.pikachat.remote/downloads/*/报告.txt" -Stream Zone.Identifier -ErrorAction Ignore
Check 'an attachment is marked as coming from the internet' ($mark -contains 'ZoneId=3')
Get-Process | Where-Object MainWindowTitle -Like '*报告*' | Stop-Process
Invoke-Click 500 300

Send-Keys '2'
Check 'an export asks where to keep it' (Wait-For { [Win]::GetForegroundWindow() -ne $window })
Start-Sleep -Seconds 1
Save-Screen '9-export'
Send-Keys '{ENTER}'
Check 'an export is kept' (Wait-For { (Get-Content "$HOME/Downloads/export.md" -ErrorAction Ignore) -eq 'exported' })

$answers = [ordered]@{
  '3' = 'screen: NotAllowedError'; '4' = 'copy: done'; '5' = 'paste: NotAllowedError'
  '6' = 'location: 1'; '7' = 'notifications: denied'
}
foreach ($answer in $answers.GetEnumerator()) {
  Send-Keys $answer.Key
  Check "the page is told '$($answer.Value)'" (Test-Log $answer.Value)
}

Send-Keys '^='
Check 'Ctrl and + enlarge the page' (Wait-For { (Get-PageWidth) -lt (Get-Size).Right - 20 }) "$(Get-PageWidth) pixels wide"
Send-Keys '^0'
Check 'Ctrl and 0 reset it' (Wait-For { (Get-PageWidth) -eq (Get-Size).Right }) "$(Get-PageWidth) pixels wide"

$before = Format-Frame (Get-Frame)
Send-Keys '8'
Check 'a page in full screen has the whole screen' (Test-Log "size $($screen.Bounds.Width)x$($screen.Bounds.Height)")
Save-Screen '10-fullscreen'
Send-Keys '{ESC}'
Check 'Escape leaves full screen' (Wait-For { (Format-Frame (Get-Frame)) -eq $before }) (Format-Frame (Get-Frame))

Get-CimInstance Win32_Process -Filter "Name = 'msedgewebview2.exe'" | Where-Object CommandLine -Like '*--type=renderer*' |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction Ignore }
Check 'the page loads again after a crash' (Test-Log 'loaded with bridge: object' 2)
Start-Sleep -Seconds 1
Invoke-Click 100 69
Save-Screen '11-after-crash'
Check 'the menu opens after a crash' (-not (Test-Stripe 40 100))
Send-Keys '{ESC}'

Stop-Process $server
Send-Keys '^r'
Check 'a server that is gone gives way to a shell page' (Test-Title 'Pika Chat Remote')
Start-Sleep -Seconds 1
Save-Screen '12-failed'
$server = Start-Server 'server-2.log'
Start-Sleep -Seconds 1
Send-Keys '{ENTER}'
Check 'retrying connects again' (Test-Title 'Smoke · Pika Chat Remote')
Check 'and is still signed in' (Test-Log 'GET / pika_theme session' 2)

Invoke-Click 100 69
Send-Keys '{UP}{ENTER}'
# Back, Add server, the server, Edit, Remove. The dialog starts on Cancel.
Send-Keys '{TAB 5}{ENTER}'
Save-Screen '13-remove'
Send-Keys '{TAB}{ENTER}'
# Add server comes first now. After that, the other server does.
Send-Keys '{TAB}{ENTER}'
Send-Keys 'http://localhost:3210{ENTER}'
Start-Sleep -Seconds 1
Save-Screen '14-added-again'
Send-Keys '{TAB 2}{ENTER}'
Check 'another server opens' (Test-Title 'Other · Pika Chat Remote')
Start-Sleep -Seconds 1
# The menu starts on the current server.
Invoke-Click 100 69
Send-Keys '{DOWN}{ENTER}'
Check 'a removed server can be added again' (Test-Title 'localhost:3210 · Pika Chat Remote')
Check 'its cookies are gone' (Test-Log 'GET / pika_theme' 3)

Send-Keys '9'
Send-Keys 't'
Invoke-Click ((Get-Size).Right - 21) 17
Check 'the close button hides the window' ((Test-Hidden) -and -not $app.HasExited)
Check 'a hidden page keeps its timers' (Wait-For { Select-String -Quiet '^ticks (2[5-9]|3\d)$' "$Out/server-2.log" }) (
  Select-String '^ticks' "$Out/server-2.log")
Send-Keys '^+ '
Check 'the shortcut shows the window' (Test-Front)
Save-Screen '15-shown'
Send-Keys 'h'
Check 'the keyboard is back in the page after hiding' (Test-Log 'key h')
Send-Keys '^+ '
Check 'the shortcut hides the window' (Test-Hidden)
Check 'a second start ends at once' ((Start-Process $exe -PassThru).WaitForExit(5000))
Check 'and shows the window' (Test-Front)
Check 'hiding keeps the temporary chat' (-not (Select-String -Quiet '^DELETE' "$Out/server-2.log"))

Send-Keys 'n'
Invoke-Click ((Get-Size).Right - 21) 17
Check 'a reply that ends while the window is hidden is announced' (Wait-For { Get-ToastLinks } 30)
Save-Screen '16-notification'
$link = 'io.github.jasonzzx.pikachat.remote:http://localhost:3210/assistant/assistant/topic'
Check 'once, with a link to its topic' ((@(Get-ToastLinks) -join ' ') -eq $link) (@(Get-ToastLinks) -join ' ')
Start-Process $link
Check 'the link shows the window' (Test-Front)
Check 'and opens the topic' (Test-Log 'GET /assistant/assistant/topic pika_theme session')
Start-Process 'io.github.jasonzzx.pikachat.remote:http://localhost:3210/api/other'
Start-Process 'io.github.jasonzzx.pikachat.remote:http://127.0.0.1:3210/assistant/assistant/other'
Start-Sleep -Seconds 2
Check 'links to anything else open nothing' (-not (Select-String -Quiet '^GET .*/other' "$Out/server-2.log"))

Send-Keys 'o'
Check 'signing in with the browser reaches the page' (Test-Log "signed in: $('t' * 43)" 1 60)
Check 'and brings the window back' (Test-Front)
Save-Screen '17-signed-in'
# With the mouse over its buttons, Windows would offer to arrange the windows.
Get-Process msedge | Stop-Process -Force

Send-Keys 'q'
Check 'the page can change what the close button does' (Test-Log 'quit on close: done')
[void][Win]::MoveWindow($window, 90, 60, 900, 600, $true)
Start-Sleep -Milliseconds 500
$before = Format-Frame (Get-Frame)
Invoke-Click ((Get-Size).Right - 65) 17
Invoke-Click ((Get-Size).Right - 21) 17
Check 'the close button ends the app' ($app.WaitForExit(5000))
Check 'closing deletes the temporary chat' (Test-Log 'DELETE /api/topics/temporary pika_theme session')
$app = Start-Process $exe -PassThru
Check 'the app starts again' (Test-Title 'localhost:3210 · Pika Chat Remote')
$window = $app.MainWindowHandle
Start-Sleep -Milliseconds 800
Check 'the window is maximized again' ([Win]::IsZoomed($window))
Save-Screen '18-maximized-again'
Invoke-Click ((Get-Size).Right - 65) 17
Check 'and goes back to its former place' ((Format-Frame (Get-Frame)) -eq $before) "$before -> $(Format-Frame (Get-Frame))"
Invoke-Click ((Get-Size).Right - 21) 17
Check 'the app ends again' ($app.WaitForExit(5000))
Start-Process $link
Check 'a link starts the app with its topic' (Test-Log 'GET /assistant/assistant/topic pika_theme session' 2)

$app = Get-Process pika-chat-remote
[void](Test-Title 'localhost:3210 · Pika Chat Remote')
$window = $app.MainWindowHandle
[void][Win]::SetForegroundWindow($window)
Start-Sleep -Seconds 1
Invoke-Click 500 300
Send-Keys 'k'
Check 'the cache is cleared, also that of a server that is not open' (Test-Log 'cache: cleared') (
  Select-String '^cache' "$Out/server-2.log")
Send-Keys '^r'
Check 'the server stays signed in' (Test-Log 'GET /assistant/assistant/topic pika_theme session' 3)
Start-Sleep -Seconds 1
Invoke-Click 100 69
Send-Keys '{UP}{ENTER}'
Check 'the other server opens again' (Test-Title 'Other · Pika Chat Remote')
Check 'and is signed in too' (@(Get-Content "$Out/server*.log" | Where-Object { $_ -eq 'GET / pika_theme' }).Count -eq 3)
Start-Sleep -Seconds 1
Send-Keys '{F12}'
Send-Keys '^+i'
Send-Keys 'v'
Check 'developer tools stay closed' ((Test-Log 'tools: developer mode is off') -and -not (Test-DevTools))
Send-Keys 'w'
Check 'until developer mode is on' (Wait-For { Test-DevTools })
Save-Screen '19-tools'
Get-Process pika-chat-remote | Stop-Process

Copy-Item "$env:LOCALAPPDATA/io.github.jasonzzx.pikachat.remote/logs/desktop.log" $Out
Check 'the app logged no errors' (-not (Select-String -Quiet '\[ERROR\]' "$Out/desktop.log"))

Stop-Process $server
Write-Host "`nWhat the page saw:"
Get-Content "$Out/server*.log" | Write-Host
Write-Host "`nWhat the app logged:"
Get-Content "$Out/desktop.log" | Write-Host
exit $failed
