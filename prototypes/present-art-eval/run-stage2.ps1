# 0.61.0 art direction eval, stage 2 only, with --ignore-stage1 (Windows PowerShell 5.1).
# User decision 2026-12-06: stage 1 run 4 K1 = 24/315 (text fields 9/225 = 4%; 15 were single avoid lines). Proceed to stage 2 anyway.
# Uses the existing out/stage1.json (run 4). Asks only the Stitch key without echo, clears it in finally. Cap: 12 screens, JPY 1,800 / 36 units.
param([string]$PlaywrightDir = $env:PLAYWRIGHT_DIR)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')
if (-not (Test-Path 'prototypes/present-art-eval/out/stage1.json')) { Write-Host 'out/stage1.json is missing. Nothing was called.'; exit 5 }
$s = Read-Host -AsSecureString 'Stitch key (stage 2)'
$bs = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
$code = 1
try {
  $env:PRESENT_ART_EVAL_PAID = '1'
  $env:PRESENT_ART_EVAL_USER_OK = '2026-12-06'
  if ($PlaywrightDir) { $env:PLAYWRIGHT_DIR = $PlaywrightDir }
  $env:STITCH_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bs)
  node prototypes/present-art-eval/stage2.mjs --ignore-stage1
  $code = $LASTEXITCODE
  Write-Host "stage 2 exit $($code) (see prototypes/present-art-eval/out/stage2-report.md and out/stage2/blind.html)."
} finally {
  Remove-Item Env:STITCH_API_KEY, Env:PRESENT_ART_EVAL_PAID, Env:PRESENT_ART_EVAL_USER_OK -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bs)
  Remove-Variable s, bs -ErrorAction SilentlyContinue
}
exit $code
