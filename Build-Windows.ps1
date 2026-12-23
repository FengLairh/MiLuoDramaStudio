$ErrorActionPreference = 'Stop'
$project = $PSScriptRoot
$desktop = Join-Path $project 'desktop'
$build = Join-Path $desktop '.build'
$studio = Join-Path $build 'studio'
$archive = Join-Path $build 'python-3.12.9-embed-amd64.zip'
$voiceSource = if ($env:MILUODRAMA_BUILD_VOICE_ARCHIVE) { [IO.Path]::GetFullPath($env:MILUODRAMA_BUILD_VOICE_ARCHIVE) } else { 'D:\WorkSpace\DSH_Space\fish_audio_voice_library\voices' }
$runtimeSource = if ($env:MILUODRAMA_BUILD_RUNTIME) { [IO.Path]::GetFullPath($env:MILUODRAMA_BUILD_RUNTIME) } else { 'E:\AI\Drama3-Local\runtime\b12651-cuda12.4' }
$modelSource = if ($env:MILUODRAMA_BUILD_MODEL_DIR) { [IO.Path]::GetFullPath($env:MILUODRAMA_BUILD_MODEL_DIR) } else { $null }
$ffmpegSource = if ($env:MILUODRAMA_BUILD_FFMPEG_DIR) { [IO.Path]::GetFullPath($env:MILUODRAMA_BUILD_FFMPEG_DIR) } else { $null }
$expectedHash = '615861FB801E8B04C847598DB4E1E46E4B046295017CAA37CB5486DDE72B5865'
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source
$architecture = & node.exe -p "process.platform + ' ' + process.arch"
if ($LASTEXITCODE -or $architecture -ne 'win32 x64') { throw 'Build requires Windows x64 Node.js.' }
New-Item -ItemType Directory -Path $build -Force | Out-Null
if (-not (Test-Path -LiteralPath $archive)) {
    $download = $archive + '.part'
    Invoke-WebRequest -Uri 'https://www.python.org/ftp/python/3.12.9/python-3.12.9-embed-amd64.zip' -OutFile $download
    if ((Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash -ne $expectedHash) {
        throw 'The downloaded Python archive did not match its SHA-256.'
    }
    Move-Item -LiteralPath $download -Destination $archive
}
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $expectedHash) {
    throw 'The cached Python archive did not match its SHA-256.'
}
if (-not (Test-Path -LiteralPath $voiceSource -PathType Container)) {
    throw "Voice archive source is missing: $voiceSource. Set MILUODRAMA_BUILD_VOICE_ARCHIVE to the voices folder."
}
if (-not (Test-Path -LiteralPath $runtimeSource -PathType Container)) {
    throw "Official llama.cpp runtime is missing: $runtimeSource. Set MILUODRAMA_BUILD_RUNTIME to the b12651-cuda12.4 folder."
}

if (Test-Path -LiteralPath $studio) {
    $resolvedStudio = (Resolve-Path -LiteralPath $studio).Path
    $resolvedBuild = (Resolve-Path -LiteralPath $build).Path
    $resolvedDesktop = (Resolve-Path -LiteralPath $desktop).Path
    if ($resolvedStudio -ne (Join-Path $resolvedBuild 'studio') -or
        $resolvedBuild -ne (Join-Path $resolvedDesktop '.build')) {
        throw 'Refusing to remove assets outside the desktop build folder.'
    }
    Remove-Item -LiteralPath $resolvedStudio -Recurse -Force
}
$backend = Join-Path $studio 'backend'
$catalog = Join-Path $backend 'catalog'
New-Item -ItemType Directory -Path $catalog -Force | Out-Null
$runtime = Join-Path $studio 'python'
Expand-Archive -LiteralPath $archive -DestinationPath $runtime
[IO.File]::AppendAllText((Join-Path $runtime 'python312._pth'), "`r`n..\backend`r`n", [Text.Encoding]::ASCII)
New-Item -ItemType Directory -Path (Join-Path $studio 'runtime') -Force | Out-Null
Copy-Item -LiteralPath $runtimeSource -Destination (Join-Path $studio 'runtime/b12651-cuda12.4') -Recurse
New-Item -ItemType Directory -Path (Join-Path $studio 'voice-library') -Force | Out-Null
Copy-Item -LiteralPath $voiceSource -Destination (Join-Path $studio 'voice-library/voices') -Recurse
if ($modelSource) {
    if (-not (Test-Path -LiteralPath (Join-Path $modelSource 'drama-3.Q5_K_S.gguf') -PathType Leaf) -or
        -not (Test-Path -LiteralPath (Join-Path $modelSource 'drama-3.mmproj-bf16-with-encoder.gguf') -PathType Leaf)) {
        throw "Model source must contain drama-3.Q5_K_S.gguf and drama-3.mmproj-bf16-with-encoder.gguf: $modelSource"
    }
    Copy-Item -LiteralPath $modelSource -Destination (Join-Path $studio 'models') -Recurse
}
if ($ffmpegSource) {
    foreach ($binary in @('ffmpeg.exe', 'ffprobe.exe')) {
        if (-not (Test-Path -LiteralPath (Join-Path $ffmpegSource $binary) -PathType Leaf)) {
            throw "FFmpeg source must contain ${binary}: $ffmpegSource"
        }
    }
    New-Item -ItemType Directory -Path (Join-Path $studio 'tools/ffmpeg') -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $ffmpegSource 'ffmpeg.exe'), (Join-Path $ffmpegSource 'ffprobe.exe') -Destination (Join-Path $studio 'tools/ffmpeg')
    Copy-Item -LiteralPath (Join-Path $project 'docs/FFMPEG-THIRD-PARTY-NOTICE.txt') -Destination (Join-Path $studio 'tools/ffmpeg')
}
foreach ($file in @('server.py','dialogue.py','model_service.py','openapi_audio.py','provider_credentials.py','seedance_audio.py','Start.ps1','Pick-ModelDirectory.ps1')) {
    Copy-Item -LiteralPath (Join-Path $project $file) -Destination $backend
}
Copy-Item -LiteralPath (Join-Path $project 'catalog/fish-zh.json') -Destination $catalog
Copy-Item -LiteralPath (Join-Path $project 'web') -Destination $backend -Recurse
$agents = Join-Path $project 'agents'
& $npm ci --prefix $agents --omit=optional --ignore-scripts --prefer-offline --no-audit --no-fund
if ($LASTEXITCODE) { throw 'Failed to restore the dialogue agent SDKs.' }
Copy-Item -LiteralPath $agents -Destination (Join-Path $backend 'agents') -Recurse
& (Join-Path $runtime 'python.exe') -B -c 'import server; print(server.MODEL_NAME)'
if ($LASTEXITCODE) { throw 'The embedded Python runtime could not import the workbench.' }

Push-Location -LiteralPath $desktop
try {
    & $npm ci --prefer-offline --no-audit --no-fund
    if ($LASTEXITCODE) { throw 'Failed to restore the pinned Electron dependencies.' }
    & $npm run dist
    if ($LASTEXITCODE) { throw 'electron-builder failed.' }
} finally {
    Pop-Location
}

$version = (Get-Content -LiteralPath (Join-Path $desktop 'package.json') -Raw | ConvertFrom-Json).version
$release = Join-Path $project 'dist/windows-electron'
foreach ($kind in @('Setup','Portable')) {
    $file = Join-Path $release "MiLuoDramaStudio-$kind-$version.exe"
    if (-not (Test-Path -LiteralPath $file)) { throw "Build artifact is missing: $file" }
    Get-FileHash -LiteralPath $file -Algorithm SHA256
}
