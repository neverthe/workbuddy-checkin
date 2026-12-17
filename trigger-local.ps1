$ErrorActionPreference = 'Continue'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$log = Join-Path $dir 'trigger.log'

function Write-Log([string]$msg) {
  Add-Content -Path $log -Value ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg) -Encoding UTF8
}

# GitHub Actions 的 schedule 定时触发不可靠（2026-12-16/17 连续两天被丢弃），
# 本机每天用 gh CLI 手动 dispatch 一次兜底，不依赖 GitHub 的 cron。
# 网络策略：先直连（实测可不走代理），失败再回退到本地代理 127.0.0.1:7897。
$gh = 'C:\Program Files\GitHub CLI\gh.exe'
$proxy = 'http://127.0.0.1:7897'

function Invoke-Dispatch([string]$mode, [string]$proxyUrl) {
  if ($proxyUrl) {
    $env:HTTP_PROXY = $proxyUrl
    $env:HTTPS_PROXY = $proxyUrl
  } else {
    Remove-Item Env:HTTP_PROXY -ErrorAction SilentlyContinue
    Remove-Item Env:HTTPS_PROXY -ErrorAction SilentlyContinue
  }
  $out = ''
  try {
    $out = & $gh workflow run checkin.yml --repo neverthe/workbuddy-checkin --ref main 2>&1 | Out-String
  } catch {
    $out = $_.Exception.Message
  }
  $code = $LASTEXITCODE
  Write-Log ("{0}: exit={1} {2}" -f $mode, $code, ($out.Trim() -replace '\s+', ' '))
  return ($code -eq 0)
}

$ok = Invoke-Dispatch 'direct' ''
if (-not $ok) {
  Invoke-Dispatch 'proxy' $proxy | Out-Null
}
