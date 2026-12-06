param([Parameter(Mandatory)][string]$EdgeDriver)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'This smoke test runs only on a disposable GitHub-hosted Windows runner, never on your own PC.'
}
if (-not (Test-Path -LiteralPath $EdgeDriver -PathType Leaf)) { throw 'Provide the matching Microsoft Edge WebView2 driver.' }
$EdgeDriver = (Resolve-Path -LiteralPath $EdgeDriver).Path
$driverCommand = (Get-Command tauri-driver -ErrorAction Stop).Source
$sourceRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$helper = Join-Path $PSScriptRoot 'updater-e2e-fixture.js'
$node = (Get-Command node -ErrorAction Stop).Source
$runRoot = Join-Path $env:RUNNER_TEMP ("minecord-updater-fixture-" + [Guid]::NewGuid().ToString('N'))
$src = Join-Path $runRoot 'source'
$install = Join-Path $runRoot 'installed'
if ($install -match '\s') { throw 'Use the hosted runner temp path without spaces for the NSIS /D flag.' }
$archive = Join-Path $runRoot 'source.tar'
$phase = Join-Path $runRoot 'feed-phase.txt'
$downloads = Join-Path $runRoot 'downloads.json'
$cert = $null
$server = $null
$driver = $null
$pushedSource = $false

function Invoke-Checked { param([string]$Binary, [string[]]$Arguments)
    & $Binary @Arguments | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "Fixture command failed: $Binary (exit $LASTEXITCODE)." }
}
function Build-Version { param([string]$Version)
    Invoke-Checked $node @($helper, 'prepare', $src, $Version)
    Invoke-Checked 'npm.cmd' @('run', 'tauri:build', '--', '--bundles', 'nsis')
    $target = Join-Path $src 'src-tauri/target'
    $matches = @(Get-ChildItem -LiteralPath $target -Recurse -File -Filter "*_${Version}_x64-setup.exe")
    if ($matches.Count -ne 1) { throw "Expected one fixture NSIS package for $Version." }
    $binaries = @(Get-ChildItem -LiteralPath $target -Recurse -File -Filter 'minecord-updater-fixture.exe' | Where-Object { $_.Directory.Name -eq 'release' })
    if ($binaries.Count -ne 1) { throw "Expected one fixture Windows executable for $Version." }
    $installer = Join-Path $runRoot "$Version.exe"
    Copy-Item -LiteralPath $matches[0].FullName -Destination $installer
    Copy-Item -LiteralPath ($matches[0].FullName + '.sig') -Destination ($installer + '.sig')
    return @{ Installer=$installer; Hash=(Get-FileHash -Algorithm SHA256 -LiteralPath $binaries[0].FullName).Hash.ToLowerInvariant() }
}
try {
    New-Item -ItemType Directory -Path $src | Out-Null
    Invoke-Checked 'git' @('-C', $sourceRoot, 'archive', '--format=tar', '-o', $archive, 'HEAD')
    Invoke-Checked 'tar.exe' @('-xf', $archive, '-C', $src)
    New-Item -ItemType File -Path (Join-Path $src '.minecord-updater-fixture') | Out-Null
    # Keys in this process are ephemeral fixtures; never inherit release signing inputs.
    foreach ($name in @('TAURI_SIGNING_PRIVATE_KEY','TAURI_SIGNING_PRIVATE_KEY_PASSWORD','MINECORD_UPDATER_PUBKEY','MINECORD_UPDATER_ENDPOINT','GH_TOKEN','GITHUB_TOKEN')) {
        Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue
    }
    $script:keyPath = Join-Path $runRoot 'fixture-signing.key'
    $script:keyPassword = [Guid]::NewGuid().ToString('N')
    Push-Location $src
    $pushedSource = $true
    Invoke-Checked $node @($helper, 'prepare', $src, '9.0.0')
    Invoke-Checked 'npm.cmd' @('ci')
    $tauriCli = Join-Path $src 'node_modules/@tauri-apps/cli/tauri.js'
    Invoke-Checked $node @($tauriCli, 'signer', 'generate', '--ci', '-p', $keyPassword, '-w', $keyPath)
    $env:TAURI_SIGNING_PRIVATE_KEY = $keyPath
    $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = $keyPassword
    $env:MINECORD_UPDATER_PUBKEY = (Get-Content -LiteralPath "$keyPath.pub" -Raw).Trim()
    $env:MINECORD_UPDATER_ENDPOINT = 'https://localhost:48751/latest.json'
    $base = Build-Version '9.0.0'
    $next = Build-Version '9.0.1'
    if ($base.Hash -eq $next.Hash) { throw 'The two fixture builds produced the same executable.' }

    $cert = New-SelfSignedCertificate -DnsName 'localhost' -CertStoreLocation 'Cert:\CurrentUser\My' -NotAfter (Get-Date).AddDays(1)
    $pfxPassword = [Guid]::NewGuid().ToString('N')
    $pfx = Join-Path $runRoot 'fixture.pfx'
    $cer = Join-Path $runRoot 'fixture.cer'
    Export-PfxCertificate -Cert $cert -FilePath $pfx -Password (ConvertTo-SecureString $pfxPassword -AsPlainText -Force) | Out-Null
    Export-Certificate -Cert $cert -FilePath $cer | Out-Null
    Import-Certificate -FilePath $cer -CertStoreLocation 'Cert:\CurrentUser\Root' | Out-Null
    $env:MINECORD_FIXTURE_PFX_PASSWORD = $pfxPassword
    Set-Content -LiteralPath $phase -Value 'tampered' -Encoding Ascii -NoNewline
    $clientScript = Join-Path $src 'public/desktop-updater.js'
    [string[]]$serveArgs = @(('"' + $helper + '"'), 'serve', ('"' + $pfx + '"'), ('"' + $next.Installer + '"'), ('"' + $clientScript + '"'))
    $server = Start-Process -FilePath $node -ArgumentList $serveArgs -PassThru -WindowStyle Hidden
    $driver = Start-Process -FilePath $driverCommand -ArgumentList @('--port', '48752', '--native-port', '48753', '--native-driver', ('"' + $EdgeDriver + '"')) -PassThru -WindowStyle Hidden
    $installed = Start-Process -FilePath $base.Installer -ArgumentList @('/S', "/D=$install") -PassThru -Wait -WindowStyle Hidden
    if ($installed.ExitCode -ne 0) { throw "Initial NSIS install failed: $($installed.ExitCode)." }
    $exe = Join-Path $install 'minecord-updater-fixture.exe'
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Fixture was not installed to its isolated requested path.' }
    Invoke-Checked $node @($helper, 'exercise', $exe, $base.Hash, $next.Hash, $phase, $downloads)
} finally {
    if ($pushedSource) { Pop-Location }
    foreach ($child in @($driver, $server)) {
        if ($null -ne $child -and -not $child.HasExited) { Stop-Process -Id $child.Id -ErrorAction SilentlyContinue }
    }
    if ($null -ne $cert) {
        Remove-Item -LiteralPath "Cert:\CurrentUser\Root\$($cert.Thumbprint)" -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath "Cert:\CurrentUser\My\$($cert.Thumbprint)" -ErrorAction SilentlyContinue
    }
    # Leave fixture diagnostics in RUNNER_TEMP only; the hosted runner is discarded by GitHub.
}
