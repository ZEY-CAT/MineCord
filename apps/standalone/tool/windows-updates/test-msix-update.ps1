# Test only. No production trust anchors, packages, or servers are used.
param([Parameter(Mandatory)][string]$Approval)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if (-not [Runtime.InteropServices.RuntimeInformation]::IsOSPlatform([Runtime.InteropServices.OSPlatform]::Windows) -or
    $env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or
    $env:RUNNER_OS -ne 'Windows' -or $Approval -cne 'RUN DISPOSABLE UPDATER TEST') {
    throw 'This command is only for an explicitly approved, disposable GitHub-hosted Windows test.'
}
$owner = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($owner)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'The disposable runner must allow its temporary certificate store setup.'
}

$name = 'MineCord.Standalone.UpdateFixture'
$publisher = 'CN=MineCord Standalone Update Fixture'
$baseVersion = '90.0.0.0'
$nextVersion = '90.0.1.0'
$origin = 'https://localhost:48661'
$node = (Get-Command node -ErrorAction Stop).Source
$helper = Join-Path $PSScriptRoot 'fixture.js'
$standalone = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$binary = Join-Path $standalone 'build/windows/x64/runner/Release'
$sourceIcon = Join-Path $standalone 'assets/minecord.png'
$root = Join-Path $env:RUNNER_TEMP ('minecord-standalone-msix-' + [Guid]::NewGuid().ToString('N'))

if (-not (Test-Path -LiteralPath (Join-Path $binary 'minecord_standalone.exe') -PathType Leaf) -or
    -not (Test-Path -LiteralPath (Join-Path $binary 'flutter_windows.dll') -PathType Leaf) -or
    -not (Test-Path -LiteralPath (Join-Path $binary 'data/flutter_assets') -PathType Container)) {
    throw 'Build the standalone Windows Release bundle before running this fixture.'
}
$reparse = [IO.FileAttributes]::ReparsePoint
if (((Get-Item -LiteralPath $binary).Attributes -band $reparse) -or
    @(Get-ChildItem -LiteralPath $binary -Recurse -Force |
        Where-Object { $_.Attributes -band $reparse } | Select-Object -First 1).Count -ne 0) {
    throw 'The staged Flutter bundle may not contain reparse points.'
}
if (-not (Get-Command Add-AppxPackage -ErrorAction SilentlyContinue)) {
    # The hosted Windows Appx module may be Windows PowerShell-only.
    Import-Module Appx -UseWindowsPowerShell -ErrorAction Stop
}
if (@(Get-AppxPackage -Name $name -ErrorAction Stop).Count -ne 0) {
    throw 'An existing fixture package was found. Refusing to touch it.'
}
$kits = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10/bin'
$sdk = Get-ChildItem -LiteralPath $kits -Directory | Where-Object {
    $_.Name -match '^10\.0\.\d+\.\d+$' -and
    (Test-Path -LiteralPath (Join-Path $_.FullName 'x64/MakeAppx.exe')) -and
    (Test-Path -LiteralPath (Join-Path $_.FullName 'x64/SignTool.exe'))
} | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
if ($null -eq $sdk) { throw 'Windows SDK x64 MakeAppx and SignTool are required.' }
$makeAppx = Join-Path $sdk.FullName 'x64/MakeAppx.exe'
$signTool = Join-Path $sdk.FullName 'x64/SignTool.exe'

function Invoke-Checked {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "Fixture command failed: $Program (exit $LASTEXITCODE)." }
}

function New-Logo {
    param([System.Drawing.Image]$Source, [string]$Destination, [int]$Size)
    $image = [System.Drawing.Bitmap]::new($Size, $Size)
    $graphics = [System.Drawing.Graphics]::FromImage($image)
    try {
        $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $graphics.DrawImage($Source, 0, 0, $Size, $Size)
        $image.Save($Destination, [Drawing.Imaging.ImageFormat]::Png)
    } finally {
        $graphics.Dispose()
        $image.Dispose()
    }
}

function New-FixturePackage {
    param([string]$Version)
    $stage = Join-Path $root ('stage-' + $Version)
    $images = Join-Path $stage 'FixtureAssets'
    $package = Join-Path $root ($Version + '.msix')
    New-Item -ItemType Directory -Path $stage | Out-Null
    Get-ChildItem -LiteralPath $binary -Force | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination $stage -Recurse -Force
    }
    New-Item -ItemType Directory -Path $images | Out-Null
    $source = [Drawing.Image]::FromFile($sourceIcon)
    try {
        New-Logo $source (Join-Path $images 'StoreLogo.png') 50
        New-Logo $source (Join-Path $images 'Square44x44Logo.png') 44
        New-Logo $source (Join-Path $images 'Square150x150Logo.png') 150
    } finally { $source.Dispose() }
    $manifest = & $node $helper manifest $Version
    if ($LASTEXITCODE -ne 0) { throw 'Could not generate the disposable app package manifest.' }
    Set-Content -LiteralPath (Join-Path $stage 'AppxManifest.xml') -Value $manifest -Encoding utf8
    Set-Content -LiteralPath (Join-Path $stage 'FixtureVersion.txt') -Value $Version -Encoding ascii -NoNewline
    Invoke-Checked $makeAppx @('pack', '/d', $stage, '/p', $package, '/h', 'SHA256')
    Invoke-Checked $signTool @('sign', '/fd', 'SHA256', '/sha1', $signingCert.Thumbprint, $package)
    Invoke-Checked $signTool @('verify', '/pa', $package)
    return $package
}

function Assert-FixturePackageIdentity {
    param([string]$Package, [string]$Version)
    $zip = [IO.Compression.ZipFile]::OpenRead($Package)
    try {
        $entry = $zip.GetEntry('AppxManifest.xml')
        if ($null -eq $entry -or $entry.Length -gt 32768) { throw 'Missing or oversized package manifest.' }
        $settings = [Xml.XmlReaderSettings]::new()
        $settings.DtdProcessing = [Xml.DtdProcessing]::Prohibit
        $settings.XmlResolver = $null
        $settings.MaxCharactersInDocument = 32768
        $settings.CloseInput = $true
        $reader = [Xml.XmlReader]::Create($entry.Open(), $settings)
        try {
            $document = [Xml.XmlDocument]::new()
            $document.XmlResolver = $null
            $document.Load($reader)
            $namespace = [Xml.XmlNamespaceManager]::new($document.NameTable)
            $namespace.AddNamespace('p', 'http://schemas.microsoft.com/appx/manifest/foundation/windows10')
            $identities = $document.SelectNodes('/p:Package/p:Identity', $namespace)
            if ($identities.Count -ne 1) { throw 'Expected exactly one package identity.' }
            $identity = $identities.Item(0)
            if ($identity.GetAttribute('Name') -cne $name -or $identity.GetAttribute('Publisher') -cne $publisher -or
                $identity.GetAttribute('Version') -cne $Version -or $identity.GetAttribute('ProcessorArchitecture') -cne 'x64') {
                throw 'The signed package identity does not match the approved fixture upgrade.'
            }
        } finally { $reader.Dispose() }
        # MSIX places a four-byte PKCX marker before the Authenticode CMS.
        # SignTool validates the package + signature first; pin its exact signer here.
        $signature = $zip.GetEntry('AppxSignature.p7x')
        if ($null -eq $signature -or $signature.Length -lt 5 -or $signature.Length -gt 1048576) {
            throw 'Missing or oversized package signature.'
        }
        $stream = $signature.Open()
        $buffer = [IO.MemoryStream]::new()
        try {
            $stream.CopyTo($buffer)
            $bytes = $buffer.ToArray()
            if ([Text.Encoding]::ASCII.GetString($bytes, 0, 4) -cne 'PKCX') { throw 'Invalid package signature prefix.' }
            $cms = [Security.Cryptography.Pkcs.SignedCms]::new()
            $cms.Decode([byte[]]$bytes[4..($bytes.Length - 1)])
            if ($cms.SignerInfos.Count -ne 1 -or
                $cms.SignerInfos[0].Certificate.GetCertHashString([Security.Cryptography.HashAlgorithmName]::SHA256) -cne
                    $signingCert.GetCertHashString([Security.Cryptography.HashAlgorithmName]::SHA256)) {
                throw 'The package is not signed by the exact temporary fixture signer.'
            }
        } finally {
            $stream.Dispose()
            $buffer.Dispose()
        }
    } finally { $zip.Dispose() }
}

function Assert-InstalledFixture {
    param([string]$Version, [string]$ExpectedFamily)
    $matches = @(Get-AppxPackage -Name $name | Where-Object { $_.Publisher -ceq $publisher })
    if ($matches.Count -ne 1 -or $matches[0].Version.ToString() -ne $Version -or
        $matches[0].Architecture.ToString() -ine 'X64') {
        throw "Expected exactly one installed x64 fixture at $Version."
    }
    $package = $matches[0]
    if ($ExpectedFamily -and $package.PackageFamilyName -cne $ExpectedFamily) {
        throw 'The upgraded package has a different Windows package family.'
    }
    if ((Get-Content -LiteralPath (Join-Path $package.InstallLocation 'FixtureVersion.txt') -Raw) -cne $Version -or
        -not (Test-Path -LiteralPath (Join-Path $package.InstallLocation 'minecord_standalone.exe') -PathType Leaf)) {
        throw 'The registered package payload does not match the expected fixture.'
    }
    return $package.PackageFamilyName
}

$signingCert = $null
$tlsCert = $null
$server = $null
$installedByFixture = $false
try {
    New-Item -ItemType Directory -Path $root | Out-Null
    Add-Type -AssemblyName System.Drawing
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    Add-Type -AssemblyName System.Security.Cryptography.Pkcs
    $signingCert = New-SelfSignedCertificate -Type Custom -KeyUsage DigitalSignature -Subject $publisher `
        -CertStoreLocation 'Cert:\CurrentUser\My' -NotAfter (Get-Date).AddDays(1) `
        -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
    $publicSigner = Join-Path $root 'throwaway-signer.cer'
    Export-Certificate -Cert $signingCert -FilePath $publicSigner | Out-Null
    Import-Certificate -FilePath $publicSigner -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople' | Out-Null
    $currentPath = New-FixturePackage $baseVersion
    $nextPath = New-FixturePackage $nextVersion

    $tlsCert = New-SelfSignedCertificate -Type SSLServerAuthentication -DnsName localhost `
        -CertStoreLocation 'Cert:\CurrentUser\My' -NotAfter (Get-Date).AddDays(1)
    $pfx = Join-Path $root 'loopback.pfx'
    $cer = Join-Path $root 'loopback.cer'
    $env:MINECORD_MSIX_TLS_PASSWORD = [Guid]::NewGuid().ToString('N')
    $secret = ConvertTo-SecureString $env:MINECORD_MSIX_TLS_PASSWORD -AsPlainText -Force
    Export-PfxCertificate -Cert $tlsCert -FilePath $pfx -Password $secret | Out-Null
    Export-Certificate -Cert $tlsCert -FilePath $cer | Out-Null
    Import-Certificate -FilePath $cer -CertStoreLocation 'Cert:\CurrentUser\Root' | Out-Null
    $server = Start-Process -FilePath $node -PassThru -WindowStyle Hidden -ArgumentList @(
        ('"' + $helper + '"'), 'serve', ('"' + $pfx + '"'), ('"' + $nextPath + '"'))
    $descriptor = Join-Path $root 'descriptor.json'
    for ($attempt = 1; $attempt -le 20; $attempt++) {
        try {
            if ($server.HasExited) { throw 'The authenticated loopback feed exited.' }
            Invoke-WebRequest -NoProxy -MaximumRedirection 0 -TimeoutSec 2 -Uri "$origin/latest.json" -OutFile $descriptor
            break
        } catch {
            if ($attempt -eq 20 -or $server.HasExited) { throw }
            Start-Sleep -Seconds 1
        }
    }
    Invoke-Checked $node @($helper, 'validate', $descriptor)

    Assert-FixturePackageIdentity $currentPath $baseVersion
    Add-AppxPackage -Path $currentPath -ErrorAction Stop
    $installedByFixture = $true
    $family = Assert-InstalledFixture $baseVersion ''
    $download = Join-Path $root 'approved-upgrade.msix'
    $feed = Get-Content -LiteralPath $descriptor -Raw | ConvertFrom-Json
    # The user of this fixture explicitly dispatched the exact test version.
    Invoke-WebRequest -NoProxy -MaximumRedirection 0 -TimeoutSec 60 -Uri $feed.url -OutFile $download
    Invoke-Checked $node @($helper, 'verify', $descriptor, $download)
    Invoke-Checked $signTool @('verify', '/pa', $download)
    Assert-FixturePackageIdentity $download $nextVersion

    # Change a payload file while retaining the package signature. The OS must
    # refuse the modified package, leaving version N registered and readable.
    $tampered = Join-Path $root 'tampered.msix'
    Copy-Item -LiteralPath $download -Destination $tampered
    $zip = [IO.Compression.ZipFile]::Open($tampered, [IO.Compression.ZipArchiveMode]::Update)
    try {
        $entry = $zip.GetEntry('FixtureVersion.txt')
        if ($null -eq $entry) { throw 'Missing fixture marker in the signed package.' }
        $entry.Delete()
        $writer = [IO.StreamWriter]::new($zip.CreateEntry('FixtureVersion.txt').Open())
        try { $writer.Write('00.0.1.0') } finally { $writer.Dispose() }
    } finally { $zip.Dispose() }
    $rejected = $false
    try { Add-AppxPackage -Path $tampered -ErrorAction Stop } catch { $rejected = $true }
    if (-not $rejected) { throw 'Windows accepted altered package bytes.' }
    [void](Assert-InstalledFixture $baseVersion $family)

    Add-AppxPackage -Path $download -ErrorAction Stop
    [void](Assert-InstalledFixture $nextVersion $family)
    Write-Host "Verified OS signature rejection and authorized MSIX upgrade $baseVersion to $nextVersion for the same isolated package family."
} finally {
    if ($null -ne $server -and -not $server.HasExited) { Stop-Process -Id $server.Id -ErrorAction SilentlyContinue }
    if ($installedByFixture) {
        Get-AppxPackage -Name $name | Where-Object { $_.Publisher -ceq $publisher } |
            ForEach-Object { Remove-AppxPackage -Package $_.PackageFullName -ErrorAction SilentlyContinue }
    }
    if ($null -ne $signingCert) {
        Remove-Item -LiteralPath "Cert:\LocalMachine\TrustedPeople\$($signingCert.Thumbprint)" -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath "Cert:\CurrentUser\My\$($signingCert.Thumbprint)" -ErrorAction SilentlyContinue
    }
    if ($null -ne $tlsCert) {
        Remove-Item -LiteralPath "Cert:\CurrentUser\Root\$($tlsCert.Thumbprint)" -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath "Cert:\CurrentUser\My\$($tlsCert.Thumbprint)" -ErrorAction SilentlyContinue
    }
    Remove-Item Env:MINECORD_MSIX_TLS_PASSWORD -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath (Join-Path $root 'loopback.pfx')) {
        Remove-Item -LiteralPath (Join-Path $root 'loopback.pfx') -Force -ErrorAction SilentlyContinue
    }
}
