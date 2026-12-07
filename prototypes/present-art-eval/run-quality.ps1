# 0.62.0-quality paid check (Windows PowerShell 5.1): 3 Stitch screens in the 12-08 shape (art direction OFF = art null, STC-001@1.5.0).
# User OK: 2026-12-07 (cap 3 screens, JPY 350 / 7 units; expected JPY 300 = 3 x 2 units x JPY 50).
# Builds functions/lib, asks only the Stitch key without echo, sets env only inside try, runs quality.mjs, clears everything in finally.
# Usage (from anywhere):
#   powershell -ExecutionPolicy Bypass -File prototypes/present-art-eval/run-quality.ps1 -PlaywrightDir <...\node_modules\playwright>
# Re-check later without calling Stitch: node prototypes/present-art-eval/quality.mjs --from-saved  (with PLAYWRIGHT_DIR set)
param([string]$PlaywrightDir = $env:PLAYWRIGHT_DIR)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')

Write-Host 'Building functions/lib ...'
Push-Location functions
npm run build
$buildCode = $LASTEXITCODE
Pop-Location
if ($buildCode -ne 0) { Write-Host "functions build failed (exit $buildCode). Nothing was called."; exit $buildCode }
if (-not $PlaywrightDir) { Write-Host 'PLAYWRIGHT_DIR is not set: visual items will be UNVERIFIED (rerun later with quality.mjs --from-saved).' }

$s = Read-Host -AsSecureString 'Stitch key (quality check)'
$bs = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
$code = 1
try {
  $env:PRESENT_ART_EVAL_PAID = '1'
  $env:PRESENT_ART_EVAL_USER_OK = '2026-12-07'
  if ($PlaywrightDir) { $env:PLAYWRIGHT_DIR = $PlaywrightDir }
  $env:STITCH_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bs)
  node prototypes/present-art-eval/quality.mjs
  $code = $LASTEXITCODE
  Write-Host "quality exit $($code) (see prototypes/present-art-eval/out/quality-report.md and out/quality/shots)."
} finally {
  Remove-Item Env:STITCH_API_KEY, Env:PRESENT_ART_EVAL_PAID, Env:PRESENT_ART_EVAL_USER_OK -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bs)
  Remove-Variable s, bs -ErrorAction SilentlyContinue
}
exit $code
