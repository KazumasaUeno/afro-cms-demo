# 0.61.0 art direction eval, paid stages 1 and 2 (PLAN_0.61.0_ART_DIRECTION 11.3). Windows PowerShell 5.1.
# User OK: 2026-12-05 (stage 1 = 15 Claude calls, worst JPY 165; stage 2 = 12 Stitch screens, worst JPY 1,800 / 36 units).
# Asks both keys without echo, sets them as env only inside try, runs stage 1, then stage 2 only if stage 1 exited 0, clears everything in finally.
# Usage (repo root or anywhere):
#   powershell -ExecutionPolicy Bypass -File prototypes/present-art-eval/run-paid.ps1 [-PlaywrightDir <...\node_modules\playwright>]
param([string]$PlaywrightDir = $env:PLAYWRIGHT_DIR)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')

Write-Host 'Building functions/lib ...'
Push-Location functions
npm run build
$buildCode = $LASTEXITCODE
Pop-Location
if ($buildCode -ne 0) { Write-Host "functions build failed (exit $buildCode). Nothing was called."; exit $buildCode }
if (-not $PlaywrightDir) { Write-Host 'PLAYWRIGHT_DIR is not set: stage 2 screenshots will be UNVERIFIED (rerun later with stage2.mjs --shots-only).' }

$a = Read-Host -AsSecureString 'Anthropic key (stage 1)'
$s = Read-Host -AsSecureString 'Stitch key (stage 2)'
$ba = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($a)
$bs = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
$code = 1
try {
  $env:PRESENT_ART_EVAL_PAID = '1'
  $env:PRESENT_ART_EVAL_USER_OK = '2026-12-05'
  if ($PlaywrightDir) { $env:PLAYWRIGHT_DIR = $PlaywrightDir }

  $env:ANTHROPIC_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ba)
  node prototypes/present-art-eval/stage1.mjs
  $code = $LASTEXITCODE
  Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue

  if ($code -ne 0) {
    Write-Host "stage 1 exit $($code): stage 2 was NOT run (see prototypes/present-art-eval/out/stage1-report.md)."
  } else {
    $env:STITCH_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bs)
    node prototypes/present-art-eval/stage2.mjs
    $code = $LASTEXITCODE
    Write-Host "stage 2 exit $($code) (see prototypes/present-art-eval/out/stage2-report.md and out/stage2/blind.html)."
  }
} finally {
  Remove-Item Env:ANTHROPIC_API_KEY, Env:STITCH_API_KEY, Env:PRESENT_ART_EVAL_PAID, Env:PRESENT_ART_EVAL_USER_OK -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ba)
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bs)
  Remove-Variable a, s, ba, bs -ErrorAction SilentlyContinue
}
exit $code
