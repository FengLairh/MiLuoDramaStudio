$ErrorActionPreference = 'Stop'
$project = $PSScriptRoot
$desktop = Join-Path $project 'desktop'
$build = Join-Path $desktop '.build'
$studio = Join-Path $build 'studio'
$archive = Join-Path $build 'python-3.12.9-embed-amd64.zip'
$expectedHash = '615861FB801E8B04C847598DB4E1E46E4B046295017CAA37CB5486DDE72B5865'
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source
$architecture = & node.exe -p 'process.platform + " " + process.arch'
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
