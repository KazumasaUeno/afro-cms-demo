# 0.62.0 strategy branching PoC, step A (text only, Claude only, no Stitch). PLAN_0.62.0_STRATEGY_BRANCHING 3. Windows PowerShell 5.1.
# User OK: 2026-12-06 (step A = up to 30 Claude calls, cap JPY 350, synthetic subjects only).
# Asks the Anthropic key without echo, sets env only inside try, runs stepA.mjs, clears everything in finally.
# Usage (from anywhere):
#   powershell -ExecutionPolicy Bypass -File prototypes/present-strategy-poc/run-stepA.ps1
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')

Write-Host 'Building functions/lib ...'
Push-Location functions
npm run build
$buildCode = $LASTEXITCODE
Pop-Location
if ($buildCode -ne 0) { Write-Host "functions build failed (exit $buildCode). Nothing was called."; exit $buildCode }

$a = Read-Host -AsSecureString 'Anthropic key (step A)'
$ba = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($a)
$code = 1
try {
  $env:PRESENT_ART_EVAL_PAID = '1'
  $env:PRESENT_ART_EVAL_USER_OK = '2026-12-06'
  $env:ANTHROPIC_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ba)
  node prototypes/present-strategy-poc/stepA.mjs
  $code = $LASTEXITCODE
  Write-Host "step A exit $($code). Report: prototypes/present-strategy-poc/out/stepA-report.md / human check: prototypes/present-strategy-poc/out/human-check.html (do not open the report before the human check)."
} finally {
  Remove-Item Env:ANTHROPIC_API_KEY, Env:PRESENT_ART_EVAL_PAID, Env:PRESENT_ART_EVAL_USER_OK -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ba)
  Remove-Variable a, ba -ErrorAction SilentlyContinue
}
exit $code
