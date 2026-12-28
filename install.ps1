# Installs the latest stable Pixlet for the current user:
#   irm https://raw.githubusercontent.com/sjchuang/pixlet/main/install.ps1 | iex
# -From takes a folder with the release files instead of downloading them.
param([string]$From)

function Install-Pixlet([string]$From) {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'   # The progress bar slows downloads down in Windows PowerShell.
    if (-not [Environment]::Is64BitOperatingSystem) { throw 'Pixlet needs 64-bit Windows.' }

    $work = Join-Path ([IO.Path]::GetTempPath()) "pixlet-$([guid]::NewGuid())"
    New-Item -ItemType Directory -Path $work | Out-Null
    try {
        if ($From) {
            Copy-Item (Join-Path $From '*-setup.exe'), (Join-Path $From 'SHA256SUMS.txt') $work
        } else {
            [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
            $release = Invoke-RestMethod 'https://api.github.com/repos/sjchuang/pixlet/releases/latest'
            Write-Host "Downloading Pixlet $($release.tag_name)..."
            foreach ($a in $release.assets | Where-Object { $_.name -like '*-setup.exe' -or $_.name -eq 'SHA256SUMS.txt' }) {
                Invoke-WebRequest $a.browser_download_url -OutFile (Join-Path $work $a.name) -UseBasicParsing
            }
        }

        $setup = Get-ChildItem $work -Filter '*-setup.exe' | Select-Object -First 1
        if (-not $setup) { throw 'The release has no Windows installer.' }
        $hash = (Get-FileHash $setup.FullName -Algorithm SHA256).Hash
        $listed = Select-String -Path (Join-Path $work 'SHA256SUMS.txt') -SimpleMatch $setup.Name
        if (-not $listed -or ($listed.Line -split '\s+')[0] -ne $hash) { throw 'The download is damaged: its checksum does not match. Please try again.' }

        Write-Host 'Installing...'
        $p = Start-Process -FilePath $setup.FullName -ArgumentList '/S' -Wait -PassThru
        if ($p.ExitCode -ne 0) { throw "The installer failed with code $($p.ExitCode)." }
        Write-Host 'Pixlet is installed. Open it from the Start menu.'
    } finally {
        Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Install-Pixlet $From
