param([Parameter(Mandatory = $true)][string]$Request)

$ErrorActionPreference = 'Stop'
$plan = Get-Content -LiteralPath $Request -Raw | ConvertFrom-Json
$target = [IO.Path]::GetFullPath($plan.target)
$log = Join-Path (Split-Path -Parent $Request) 'install.log'
$lastError = Join-Path (Split-Path -Parent (Split-Path -Parent $Request)) 'last-error.json'
$swapped = $false

function Quote-Argument([string]$value) {
    '"' + ($value -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"'
}

function Start-Workbench {
    $arguments = @($plan.restartArguments | ForEach-Object { Quote-Argument $_ }) -join ' '
    Start-Process -FilePath $target -WorkingDirectory (Split-Path -Parent $target) -ArgumentList $arguments
}

try {
    $appPid = [int]$plan.appPid
    if ($appPid -le 0 -or @('installed','portable') -notcontains $plan.mode -or $plan.sha256 -notmatch '^[a-fA-F0-9]{64}$') {
        throw 'Invalid update plan.'
    }
    $runningApp = Get-Process -Id $appPid -ErrorAction SilentlyContinue
    if ($runningApp) {
        try { Wait-Process -InputObject $runningApp -Timeout 45 -ErrorAction Stop }
        catch { if (Get-Process -Id $appPid -ErrorAction SilentlyContinue) { throw } }
    }
    if ((Get-FileHash -LiteralPath $plan.package -Algorithm SHA256).Hash -ne $plan.sha256) {
        throw 'The downloaded executable did not match its SHA-256.'
    }

    if ($plan.mode -eq 'installed') {
        $destination = Split-Path -Parent $target
        # NSIS reads /D= as the final argument, including spaces in the path.
        $arguments = '/S --updated /D=' + $destination
        $installer = Start-Process -FilePath $plan.package -ArgumentList $arguments -WindowStyle Hidden -PassThru -Wait
        if ($installer.ExitCode -ne 0 -or !(Test-Path -LiteralPath $target -PathType Leaf)) {
            throw "NSIS installation failed with exit code $($installer.ExitCode)."
        }
    } else {
        if ((Split-Path -Parent $plan.package) -ne (Split-Path -Parent $target) -or
            (Split-Path -Parent $plan.backup) -ne (Split-Path -Parent $target)) {
            throw 'The portable replacement must be on the same volume and in the same directory.'
        }
        for ($attempt = 0; $attempt -lt 60; $attempt++) {
            try {
                [IO.File]::Replace($plan.package, $target, $plan.backup, $true)
                $swapped = $true
                break
            } catch [IO.IOException] {
                Start-Sleep -Milliseconds 400
            }
        }
        if (!$swapped) { throw 'The previous portable executable is still in use.' }
    }
    if (Test-Path -LiteralPath $lastError) { Remove-Item -LiteralPath $lastError -Force }
    Start-Workbench
    if ($swapped -and (Test-Path -LiteralPath $plan.backup)) { Remove-Item -LiteralPath $plan.backup -Force -ErrorAction SilentlyContinue }
    if ($plan.cached -and (Split-Path -Parent $plan.cached) -eq (Split-Path -Parent $Request)) {
        Remove-Item -LiteralPath $plan.cached -Force -ErrorAction SilentlyContinue
    }
    Add-Content -LiteralPath $log -Value 'Update installed and restart requested.' -ErrorAction SilentlyContinue
} catch {
    Add-Content -LiteralPath $log -Value $_.Exception.Message
    '{"error":"updateInstallFailed"}' | Set-Content -LiteralPath $lastError -Encoding ascii
    if ($swapped -and (Test-Path -LiteralPath $plan.backup)) {
        try { [IO.File]::Replace($plan.backup, $target, $null, $true) } catch { Add-Content -LiteralPath $log -Value 'Portable rollback failed.' }
    }
    if (Test-Path -LiteralPath $target -PathType Leaf) { Start-Workbench }
    exit 1
}
