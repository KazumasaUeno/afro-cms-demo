# 1210 variant layouts (STC-001@1.8.0) paid check (Windows PowerShell 5.1). User OK 2026-12-10: cap JPY 3,000, no retries, no deploy, no prod DB.
# Asks the Stitch key once without echo, runs run.mjs per subject in order (cafe -> recruit -> aigran; 3 generates each, 9 total max),
# stops at the first failed subject, then writes out/compare.html and clears the key.
# Usage (from anywhere):
#   powershell -ExecutionPolicy Bypass -File <worktree>\prototypes\present-layout-live\run.ps1
#   powershell -ExecutionPolicy Bypass -File <worktree>\prototypes\present-layout-live\run.ps1 -Runs aigran   # resume after a stop
param([string[]]$Runs = @('cafe', 'recruit', 'aigran'))
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')
$pw = 'C:\Users\afro\Documents\GitHub\agent-base-single\node_modules\playwright'
$s = Read-Host -AsSecureString 'Stitch key'
$bs = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
$code = 0
try {
  $env:PRESENT_LAYOUT_LIVE_USER_OK = '2026-12-10'
  if (Test-Path $pw) { $env:PLAYWRIGHT_DIR = $pw }
  $env:STITCH_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bs)
  foreach ($r in $Runs) {
    node prototypes/present-layout-live/run.mjs --run $r
    $code = $LASTEXITCODE
    if ($code -ne 0) { Write-Host "STOP: $r exited $code. Later subjects were not run."; break }
  }
} finally {
  Remove-Item Env:STITCH_API_KEY, Env:PRESENT_LAYOUT_LIVE_USER_OK -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bs)
  Remove-Variable s, bs -ErrorAction SilentlyContinue
}
node prototypes/present-layout-live/compare.mjs
Write-Host "exit $code. Output: prototypes/present-layout-live/out/live/<run>/ and out/compare.html"
exit $code
