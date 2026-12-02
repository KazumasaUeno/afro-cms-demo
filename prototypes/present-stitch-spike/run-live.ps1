# U0 live run helper for Windows PowerShell 5.1. Asks the Stitch key without echo, runs run-live.mjs, then clears the key.
# Usage:  powershell -ExecutionPolicy Bypass -File prototypes/present-stitch-spike/run-live.ps1 [run-live.mjs options]
# Default options (no args): --device DESKTOP --web-only --fife-width 1280 --rounds 2
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')
$opts = if ($args.Count -gt 0) { $args } else { @('--device', 'DESKTOP', '--web-only', '--fife-width', '1280', '--rounds', '2') }
$s = Read-Host -AsSecureString 'Stitch key'
$b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
try {
  $env:STITCH_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)
  Write-Host "options: $($opts -join ' ')"
  node prototypes/present-stitch-spike/run-live.mjs @opts
} finally {
  Remove-Item Env:STITCH_API_KEY -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b)
  Remove-Variable s, b -ErrorAction SilentlyContinue
}
