# Local only: start the Firebase emulators with real AI generation for the live proposal.
# Run in a PowerShell tab where `bwenv -Names ANTHROPIC_API_KEY,GEMINI_API_KEY` (plus OPENAI_API_KEY for OpenAI) has already loaded the keys.
# Keys stay in this tab's environment only (never written to a file).
#   powershell -ExecutionPolicy Bypass -File .\start-live-local.ps1 -Strategy angles   # method B
#   powershell -ExecutionPolicy Bypass -File .\start-live-local.ps1 -Strategy roles    # current method
#   powershell -ExecutionPolicy Bypass -File .\start-live-local.ps1 -Design openai -Image openai   # design gpt-6.3-astra, images gpt-image-2.6
param(
    [ValidateSet('angles', 'roles')]
    [string]$Strategy = 'angles',
    [switch]$NoImages,
    # Design AI: gemini (gemini-4-hydrogen) or openai (gpt-6.3-astra)
    [ValidateSet('gemini', 'openai')]
    [string]$Design = 'gemini',
    # Image AI: gemini (gemini-nano-banana-3) or openai (gpt-image-2.6)
    [ValidateSet('gemini', 'openai')]
    [string]$Image = 'gemini',
    # Reasoning effort for gpt-6.3-astra
    [ValidateSet('low', 'medium', 'high')]
    [string]$Effort = 'medium'
)

# GEMINI_API_KEY is always needed (the image mismatch check uses Gemini). OPENAI_API_KEY only when OpenAI is chosen.
$need = @('ANTHROPIC_API_KEY', 'GEMINI_API_KEY')
if ($Design -eq 'openai' -or $Image -eq 'openai') { $need += 'OPENAI_API_KEY' }
$missing = $need | Where-Object { -not [Environment]::GetEnvironmentVariable($_) }
if ($missing) {
    Write-Host "Missing in this tab: $($missing -join ', '). Run: bwenv -Names $($need -join ',')"
    exit 1
}

$env:PRESENT_AI_MODE = 'on'
$env:PRESENT_RUN_TTL_HOURS = '48'
$env:PRESENT_JPY_PER_USD = '160'
$env:PRESENT_STITCH_JPY_PER_SCREEN = '50'
$env:PRESENT_DESIGN_PROVIDER = $Design
$imageModel = if ($Image -eq 'openai') { 'gpt-image-2.6-sunburst' } else { 'gemini-nano-banana-3' }
$env:PRESENT_IMAGE_MODEL = $imageModel
$env:PRESENT_DESIGN_STRATEGY = $Strategy
$env:PRESENT_LOCAL_CHROME_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'

# Stop a leftover Firestore/Storage emulator from a previous run (Ctrl+C sometimes leaves the java process holding the port).
Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*cloud-firestore-emulator*' -or $_.CommandLine -like '*cloud-storage-rules-runtime*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -Confirm:$false }

# The emulator gives params from functions\.env.local priority over this tab's env, so write the switch there (no secrets in that file).
$envLocal = Join-Path $PSScriptRoot 'functions\.env.local'
# Image generation (method B, stage 2: illustrations and background textures). -NoImages turns it off.
$art = if ($NoImages -or $Strategy -ne 'angles') { 'off' } else { 'on' }
$set = [ordered]@{
    PRESENT_DESIGN_STRATEGY     = $Strategy
    PRESENT_ART_IMAGES          = $art
    PRESENT_DESIGN_PROVIDER     = $Design
    PRESENT_OPENAI_MODEL        = 'gpt-6.3-astra'
    PRESENT_OPENAI_EFFORT       = $Effort
    PRESENT_IMAGE_MODEL         = $imageModel
    PRESENT_IMAGE_JPY_PER_IMAGE = '8'
}
$pattern = '^(' + (($set.Keys | ForEach-Object { [regex]::Escape($_) }) -join '|') + ')='
$lines = @(Get-Content $envLocal -Encoding UTF8 | Where-Object { $_ -notmatch $pattern }) + @($set.Keys | ForEach-Object { "$_=$($set[$_])" })
[System.IO.File]::WriteAllLines($envLocal, $lines, (New-Object System.Text.UTF8Encoding $false))

Write-Host "Starting emulators: strategy=$Strategy images=$art design=$Design image=$imageModel (Ctrl+C to stop)"
Set-Location $PSScriptRoot
npm run emulators
