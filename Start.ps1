param(
    [switch]$WebOnly,
    [switch]$EngineOnly,
    [switch]$StopEngine,
    [switch]$SingleGpu,
    [int]$CpuMoeLayers = 20,
    [string]$DataDir,
    [string]$ModelRoot = $env:MILUODRAMA_MODEL_ROOT,
    [string]$ModelDir = $env:MILUODRAMA_MODEL_DIR
)

$ErrorActionPreference = 'Stop'
$project = $PSScriptRoot
$installation = if ($ModelRoot) { [IO.Path]::GetFullPath($ModelRoot) } else { 'E:/AI/Drama3-Local' }
$webPort = 8768
$enginePort = 8767
$logs = if ($DataDir) { [IO.Path]::GetFullPath($DataDir) } else { Join-Path $project 'data' }
New-Item -ItemType Directory -Force -Path $logs | Out-Null
$credential = Join-Path $logs 'engine-key.txt'
$enginePidFile = Join-Path $logs 'engine.pid'
$packagedRuntime = Join-Path $project '../runtime/b12651-cuda12.4'
$runtime = if (Test-Path -LiteralPath $packagedRuntime -PathType Container) {
    [IO.Path]::GetFullPath($packagedRuntime)
} else {
    Join-Path $installation 'runtime/b12651-cuda12.4'
}
$modelName = 'drama-3.Q5_K_S.gguf'
$projectorName = 'drama-3.mmproj-bf16-with-encoder.gguf'
$choiceFile = Join-Path $logs 'model-directory.json'
$chosen = if (Test-Path -LiteralPath $choiceFile -PathType Leaf) {
    (Get-Content -LiteralPath $choiceFile -Raw -Encoding UTF8 | ConvertFrom-Json).directory
}
$preferredDir = if ($chosen) { [IO.Path]::GetFullPath($chosen) }
             elseif ($ModelDir) { [IO.Path]::GetFullPath($ModelDir) }
             elseif ($logs -eq (Join-Path $project 'data')) { Join-Path $project 'model' }
             else { Join-Path $logs 'model' }
$packagedModels = Join-Path $project '../models'
$fallback = if (Test-Path -LiteralPath $packagedModels -PathType Container) {
    [IO.Path]::GetFullPath($packagedModels)
} else {
    Join-Path $installation 'models'
}
$preferredReady = (Test-Path -LiteralPath (Join-Path $preferredDir $modelName) -PathType Leaf) -and
    (Test-Path -LiteralPath (Join-Path $preferredDir $projectorName) -PathType Leaf)
$selectedDirectory = if ($chosen -or $preferredReady) { $preferredDir } else { $fallback }
$model = Join-Path $selectedDirectory $modelName
$projector = Join-Path $selectedDirectory $projectorName

function IsListening([int]$port) {
    $client = [System.Net.Sockets.TcpClient]::new()
    try {
        $client.Connect('127.0.0.1', $port)
        return $true
    } catch {
        return $false
    } finally {
        $client.Dispose()
    }
}

function ReportEnginePortConflict {
    [Console]::Error.WriteLine("Port $enginePort is in use by another workspace or application. Stop it from the original workspace before retrying.")
    exit 17
}

function ManagedEngine {
    $engineProcessId = 0
    if (-not (Test-Path -LiteralPath $enginePidFile) -or
        -not [int]::TryParse((Get-Content -LiteralPath $enginePidFile -TotalCount 1), [ref]$engineProcessId) -or
        $engineProcessId -le 0) { return }
    $engineProcess = Get-Process -Id $engineProcessId -ErrorAction SilentlyContinue
    if (-not $engineProcess) { return }
    $details = Get-CimInstance Win32_Process -Filter "ProcessId=$engineProcessId"
    if (-not $details.CommandLine) { return }
    $runtimePrefix = [IO.Path]::GetFullPath($runtime).TrimEnd('\') + '\'
    $commandLine = $details.CommandLine -replace '/', '\'
    # A running worker can still use the previous folder until its next start.
    $modelArgument = '(?:^|\s)-m\s+"[^"]*\\' + [Regex]::Escape($modelName) + '"(?=\s|$)'
    if (-not $engineProcess.Path -or -not $engineProcess.Path.StartsWith($runtimePrefix, [StringComparison]::OrdinalIgnoreCase) -or
        $engineProcess.ProcessName -ne 'llama-server' -or $commandLine -notmatch "--port\s+$enginePort(?:\s|$)" -or
        $commandLine -notmatch $modelArgument -or
        $commandLine -notmatch ('(?:^|\s)--api-key-file\s+"' + [Regex]::Escape($credential) + '"(?=\s|$)')) { return }
    return $engineProcess
}

if ($StopEngine) {
    $engineProcess = ManagedEngine
    if ($engineProcess) {
        Stop-Process -InputObject $engineProcess -ErrorAction Stop
        for ($attempt = 0; $attempt -lt 48; $attempt++) {
            if (-not (Get-Process -Id $engineProcess.Id -ErrorAction SilentlyContinue)) { break }
            Start-Sleep -Milliseconds 250
        }
        if (Get-Process -Id $engineProcess.Id -ErrorAction SilentlyContinue) { throw 'The model process did not exit.' }
        Remove-Item -LiteralPath $enginePidFile
    }
    if (IsListening $enginePort) { ReportEnginePortConflict }
    Write-Output 'Drama 3 stopped.'
    return
}

if (-not $WebOnly -and (IsListening $enginePort) -and -not (ManagedEngine)) {
    ReportEnginePortConflict
}

if (-not $WebOnly -and -not (IsListening $enginePort) -and -not (ManagedEngine)) {
    $server = Get-ChildItem -LiteralPath $runtime -Recurse -File -Filter 'llama-server.exe' |
        Select-Object -First 1
    if (-not $server -or -not (Test-Path -LiteralPath $model -PathType Leaf) -or
        -not (Test-Path -LiteralPath $projector -PathType Leaf)) {
        throw 'Drama 3 GGUF, projector, and official llama.cpp runtime must be installed first.'
    }
    if (-not (Test-Path -LiteralPath $credential)) {
        $random = [Security.Cryptography.RandomNumberGenerator]::Create()
        try {
            $keyBytes = New-Object byte[] 32
            $random.GetBytes($keyBytes)
            [IO.File]::WriteAllText($credential, [Convert]::ToBase64String($keyBytes), [Text.Encoding]::ASCII)
        } finally {
            $random.Dispose()
        }
    }
    $list = nvidia-smi --query-gpu=name,uuid --format=csv,noheader
    $preferred = $list | Where-Object { $_ -match 'RTX 3090,' } | Select-Object -First 1
    $previous = $env:CUDA_VISIBLE_DEVICES
    try {
        if ($SingleGpu -or @($list).Count -lt 2) {
            if ($preferred) { $env:CUDA_VISIBLE_DEVICES = $preferred.Split(',')[1].Trim() }
            $compute = '--split-mode none --n-cpu-moe {0}' -f $CpuMoeLayers
        } else {
            $cudaDevices = & $server.FullName --list-devices
            $split = if ($cudaDevices -match 'CUDA0: NVIDIA GeForce RTX 3090') { '0.60,0.40' } else { '0.40,0.60' }
            $projectorDevice = if ($split -eq '0.60,0.40') { 'CUDA0' } else { 'CUDA1' }
            $compute = "--split-mode layer --tensor-split $split --mmproj-device $projectorDevice"
        }
        $arguments = '--host 127.0.0.1 --port {0} -m "{1}" --mmproj "{2}" --alias drama3-q5ks --ctx-size 4096 --parallel 1 -ngl 99 {3} --no-webui --no-warmup --offline --api-key-file "{4}" --cors-origins http://127.0.0.1:8768' -f $enginePort,$model,$projector,$compute,$credential
        $start = @{
            FilePath = $server.FullName
            WorkingDirectory = $server.DirectoryName
            ArgumentList = $arguments
            RedirectStandardError = (Join-Path $logs 'drama3-engine.err.log')
            RedirectStandardOutput = (Join-Path $logs 'drama3-engine.out.log')
            PassThru = $true
            WindowStyle = 'Hidden'
        }
        $process = Start-Process @start
        Set-Content -Encoding ascii -LiteralPath $enginePidFile -Value $process.Id
    } finally {
        $env:CUDA_VISIBLE_DEVICES = $previous
    }
}

if ($EngineOnly) { return }

if (-not (IsListening $webPort)) {
    $start = @{
        FilePath = (Get-Command python.exe).Source
        WorkingDirectory = $project
        ArgumentList = ('-B -u "{0}/server.py" --port {1} --data-dir "{2}"' -f $project,$webPort,$logs)
        RedirectStandardError = (Join-Path $logs 'web.err.log')
        RedirectStandardOutput = (Join-Path $logs 'web.out.log')
        PassThru = $true
        WindowStyle = 'Hidden'
    }
    $web = Start-Process @start
    Set-Content -Encoding ascii -LiteralPath (Join-Path $logs 'web.pid') -Value $web.Id
}
Write-Output "MiLuoDramaStudio: http://127.0.0.1:$webPort"
