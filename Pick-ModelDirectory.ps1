param([string]$InitialDirectory, [string]$DialogTitle)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
[Windows.Forms.Application]::EnableVisualStyles()
$owner = New-Object Windows.Forms.Form
$picker = New-Object Windows.Forms.FolderBrowserDialog
try {
    $owner.ShowInTaskbar = $false
    $owner.TopMost = $true
    $owner.Opacity = 0
    $owner.Show()
    $picker.Description = $DialogTitle
    $picker.ShowNewFolderButton = $false
    if (Test-Path -LiteralPath $InitialDirectory -PathType Container) { $picker.SelectedPath = $InitialDirectory }
    if ($picker.ShowDialog($owner) -eq [Windows.Forms.DialogResult]::OK) {
        [Console]::OutputEncoding = New-Object Text.UTF8Encoding($false)
        [Console]::Write($picker.SelectedPath)
    }
} finally {
    $picker.Dispose()
    $owner.Dispose()
}
