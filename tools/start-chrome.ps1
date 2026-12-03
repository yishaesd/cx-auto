# start-chrome.ps1 —— 用独立 profile + 调试端口启动 Chrome（Windows）
#
# 用法:
#   .\tools\start-chrome.ps1                # 默认 9222 端口，profile 在 .\chrome-profile
#   .\tools\start-chrome.ps1 -Port 9333     # 换端口
#   .\tools\start-chrome.ps1 -Reset         # 丢弃旧 profile 重新开始（需要重新登录）
#
# 说明：Chrome 137+ 已经把 --load-extension 砍掉了，所以这里只开调试端口，
#       脚本走 CDP 直接操作页面，不需要装任何扩展。
[CmdletBinding()]
param(
  [int]$Port = 9222,
  [string]$ProfileDir = (Join-Path $PSScriptRoot '..\chrome-profile'),
  [string]$StartUrl = 'https://i.chaoxing.com',
  [switch]$Reset
)

$ErrorActionPreference = 'Stop'

$candidates = @(
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { $_ -and (Test-Path $_) }

if (-not $candidates) {
  throw '没找到 Chrome/Edge。请手动用 --remote-debugging-port 启动浏览器。'
}
$exe = $candidates[0]

$ProfileDir = [System.IO.Path]::GetFullPath($ProfileDir)
if ($Reset -and (Test-Path $ProfileDir)) {
  Write-Host "清空旧 profile: $ProfileDir"
  Remove-Item $ProfileDir -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $ProfileDir | Out-Null

# 端口已被占用 → 说明已经开着一个，直接告诉用户
$busy = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($busy) {
  Write-Host "端口 $Port 已在监听，直接复用（浏览器应该已经开着）。"
  exit 0
}

$args = @(
  "--remote-debugging-port=$Port",
  "--user-data-dir=`"$ProfileDir`"",
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-features=Translate',
  $StartUrl
)

Write-Host "启动: $exe"
Write-Host "端口: $Port"
Write-Host "Profile: $ProfileDir"
Start-Process -FilePath $exe -ArgumentList $args

Start-Sleep -Seconds 3
try {
  $ver = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 5
  Write-Host "OK: $($ver.Browser)" -ForegroundColor Green
  Write-Host '现在在浏览器里登录学习通，进入课程任意页面，然后运行:  node auto.mjs 0 3'
} catch {
  Write-Warning "端口 $Port 还没响应，等一下再试，或检查是否有别的 Chrome 占用了这个 profile。"
}
