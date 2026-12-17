$ErrorActionPreference = 'Continue'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$log = Join-Path $dir 'trigger.log'

function Write-Log([string]$msg) {
  Add-Content -Path $log -Value ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg) -Encoding UTF8
}

# GitHub Actions 的 schedule 定时触发不可靠（2026-12-16/17 连续两天被丢弃），
# 本机每天用 gh CLI 手动 dispatch 一次兜底，不依赖 GitHub 的 cron。
$gh = 'C:\Program Files\GitHub CLI\gh.exe'
$env:HTTP_PROXY = 'http://127.0.0.1:7897'
$env:HTTPS_PROXY = 'http://127.0.0.1:7897'

try {
  $out = & $gh workflow run checkin.yml --repo neverthe/workbuddy-checkin --ref main 2>&1 | Out-String
  $code = $LASTEXITCODE
  Write-Log ("dispatch exit={0} {1}" -f $code, ($out.Trim() -replace '\s+', ' '))
} catch {
  Write-Log ("ERROR: " + $_.Exception.Message)
}
