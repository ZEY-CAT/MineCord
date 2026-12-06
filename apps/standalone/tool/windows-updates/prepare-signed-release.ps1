# Prepare signed candidate assets only. Nothing is installed or published.
[CmdletBinding(DefaultParameterSetName='Successor')]
param(
    [Parameter(Mandatory)][ValidatePattern('^[1-9]\d{0,4}\.\d{1,5}\.\d{1,5}$')][string]$Version,
    [Parameter(Mandatory)][ValidatePattern('^[a-f0-9]{40}$')][string]$ApprovedCommit,
    [Parameter(Mandatory)][string]$ApproveSigning,
    [Parameter(Mandatory)][string]$Publisher,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F]{64}$')][string]$SignerSha256,
    [Parameter(Mandatory)]
    [ValidateSet('https://timestamp.digicert.com','https://timestamp.acs.microsoft.com')]
    [string]$TimestampUrl,
    [Parameter(Mandatory, ParameterSetName='Successor')][string]$PreviousIdentity,
    [Parameter(Mandatory, ParameterSetName='First')][switch]$FirstStandaloneRelease
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if (-not [Runtime.InteropServices.RuntimeInformation]::IsOSPlatform([Runtime.InteropServices.OSPlatform]::Windows) -or
    $env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows' -or
    $env:GITHUB_REPOSITORY -cne 'ZEY-CAT/MineCord' -or $env:GITHUB_REF -cne 'refs/heads/main' -or
    $env:GITHUB_EVENT_NAME -cne 'workflow_dispatch' -or $ApproveSigning -cne 'PREPARE SIGNED ASSETS ONLY' -or
    $env:GITHUB_SHA -cne $ApprovedCommit) {
    throw 'Signing requires explicit approval for the exact commit in a trusted hosted Windows main-branch job.'
}
$standalone = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$repo = (Resolve-Path (Join-Path $standalone '../..')).Path
$sourceHead = & git -C $repo rev-parse HEAD
if ($LASTEXITCODE -ne 0 -or $sourceHead -cne $ApprovedCommit) {
    throw 'Checked-out source is not the exact approved commit.'
}
$trackedChanges = & git -C $repo status --porcelain --untracked-files=no
if ($LASTEXITCODE -ne 0 -or $trackedChanges) {
    throw 'Release packaging requires unchanged, tracked source files.'
}
$bundle = Join-Path $standalone 'build/windows/x64/runner/Release'
$required = @('minecord_standalone.exe', 'flutter_windows.dll', 'data/app.so', 'data/icudtl.dat')
foreach ($relative in $required) {
    if (-not (Test-Path -LiteralPath (Join-Path $bundle $relative) -PathType Leaf)) {
        throw "Standalone Windows Release build is incomplete: $relative."
    }
}
if (-not (Test-Path -LiteralPath (Join-Path $bundle 'data/flutter_assets') -PathType Container)) {
    throw 'The bundled Flutter assets are missing.'
}
$rootBundle = Get-Item -LiteralPath $bundle
$files = @(Get-ChildItem -LiteralPath $bundle -Recurse -Force)
$unsafe = @($rootBundle) + $files | Where-Object {
    $_.Attributes -band [IO.FileAttributes]::ReparsePoint -or
    $_.Name -match '^(?:\.env(?:\.|$)|\.git$|node_modules$|AppxManifest\.xml$|AppxSignature\.p7x$|AppxBlockMap\.xml$|data\.json$)' -or
    $_.Extension -match '^\.(?:pem|pfx|p12|key|sqlite|sqlite3|db|msix|appinstaller)$'
}
if ($unsafe) { throw 'The standalone bundle contains unexpected or unsafe packaging inputs.' }
$stream = [IO.File]::OpenRead((Join-Path $bundle 'minecord_standalone.exe'))
$binary = [IO.BinaryReader]::new($stream)
try {
    if ($binary.ReadUInt16() -ne 0x5A4D -or $stream.Length -lt 70) { throw 'Expected a Windows executable.' }
    $stream.Position = 0x3C
    $offset = $binary.ReadUInt32()
    if ($offset -lt 64 -or $offset -gt $stream.Length - 6) { throw 'Invalid PE header offset.' }
    $stream.Position = $offset
    if ($binary.ReadUInt32() -ne 0x4550 -or $binary.ReadUInt16() -ne 0x8664) {
        throw 'Expected an x64 Windows executable for this package.'
    }
} finally { $binary.Dispose() }

$certs = @(Get-ChildItem Cert:\CurrentUser\My | Where-Object {
    $_.HasPrivateKey -and $_.Subject -ceq $Publisher -and
      $_.GetCertHashString([Security.Cryptography.HashAlgorithmName]::SHA256) -ieq $SignerSha256
})
if ($certs.Count -ne 1) { throw 'The exact authorized production signing certificate is not provisioned.' }
$signer = $certs[0]
if ($signer.Issuer -ceq $signer.Subject -or $signer.NotBefore -gt (Get-Date) -or $signer.NotAfter -le (Get-Date) -or
    @($signer.EnhancedKeyUsageList | Where-Object { $_.ObjectId -eq '1.3.6.1.5.5.7.3.3' }).Count -ne 1) {
    throw 'A non-expired, non-self-signed code-signing certificate is required.'
}
$chain = [Security.Cryptography.X509Certificates.X509Chain]::new()
try {
    $chain.ChainPolicy.ApplicationPolicy.Add([Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.3')) | Out-Null
    $chain.ChainPolicy.UrlRetrievalTimeout = [TimeSpan]::FromSeconds(15)
    if (-not $chain.Build($signer)) { throw 'Windows could not authenticate the approved signing certificate chain.' }
} finally { $chain.Dispose() }

$kits = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10/bin'
$sdk = Get-ChildItem -LiteralPath $kits -Directory | Where-Object {
    $_.Name -match '^10\.0\.\d+\.\d+$' -and
    (Test-Path -LiteralPath (Join-Path $_.FullName 'x64/MakeAppx.exe')) -and
    (Test-Path -LiteralPath (Join-Path $_.FullName 'x64/SignTool.exe'))
} | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
if ($null -eq $sdk) { throw 'Windows SDK x64 MakeAppx and SignTool are required.' }
$makeAppx = Join-Path $sdk.FullName 'x64/MakeAppx.exe'
$signTool = Join-Path $sdk.FullName 'x64/SignTool.exe'
$node = (Get-Command node -ErrorAction Stop).Source
$helper = Join-Path $PSScriptRoot 'release-assets.js'
. (Join-Path $PSScriptRoot 'msix-package-identity.ps1')
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.Security.Cryptography.Pkcs

function Invoke-Checked {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "Release asset preparation failed: $Program (exit $LASTEXITCODE)." }
}

$transaction = Join-Path $env:RUNNER_TEMP ('minecord-msix-release-' + [Guid]::NewGuid().ToString('N'))
$generated = Join-Path $transaction 'generated'
$staging = Join-Path $transaction 'application'
$verified = Join-Path $transaction 'verified-assets'
$success = $false
try {
    New-Item -ItemType Directory -Path $transaction, $staging, $verified | Out-Null
    if ($FirstStandaloneRelease) { $identityArgument = '--first-release' }
    else { $identityArgument = (Resolve-Path -LiteralPath $PreviousIdentity).Path }
    Invoke-Checked $node @($helper, $Version, (Join-Path $standalone 'pubspec.yaml'), $Publisher, $generated, $identityArgument)

    # The unpackaged preview helper must not be shipped as the MSIX upgrade path.
    Get-ChildItem -LiteralPath $bundle -Force | Where-Object {
        $_.Name -notin @('Set-MineCordBrowserSignIn.ps1', 'BROWSER_SIGN_IN.md') -and $_.Extension -ne '.pdb'
    } | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $staging -Recurse }
    $logos = Join-Path $staging 'MineCordPackageAssets'
    New-Item -ItemType Directory -Path $logos | Out-Null
    $source = [Drawing.Image]::FromFile((Join-Path $standalone 'assets/minecord.png'))
    try {
        foreach ($logo in @(@{ File='StoreLogo.png'; Size=50 }, @{ File='Square44x44Logo.png'; Size=44 }, @{ File='Square150x150Logo.png'; Size=150 })) {
            $bitmap = [Drawing.Bitmap]::new($logo.Size, $logo.Size)
            $graphics = [Drawing.Graphics]::FromImage($bitmap)
            try {
                $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $graphics.DrawImage($source, 0, 0, $logo.Size, $logo.Size)
                $bitmap.Save((Join-Path $logos $logo.File), [Drawing.Imaging.ImageFormat]::Png)
            } finally { $graphics.Dispose(); $bitmap.Dispose() }
        }
    } finally { $source.Dispose() }
    Copy-Item -LiteralPath (Join-Path $generated 'AppxManifest.xml') -Destination $staging
    $packageName = "MineCord-Standalone-Windows-x64-$Version.msix"
    $package = Join-Path $verified $packageName
    Invoke-Checked $makeAppx @('pack','/d',$staging,'/p',$package,'/h','SHA256')
    Invoke-Checked $signTool @('sign','/fd','SHA256','/sha1',$signer.Thumbprint,'/tr',$TimestampUrl,'/td','SHA256',$package)
    Invoke-Checked $signTool @('verify','/pa','/all','/tw',$package)
    Assert-MineCordMsixIdentity $package "$Version.0" 'ZEYCAT.MineCord.Standalone' $Publisher $signer
    Copy-Item -LiteralPath (Join-Path $generated 'MineCord-Standalone-Windows-x64.appinstaller') -Destination $verified
    Copy-Item -LiteralPath (Join-Path $generated 'MineCord-Standalone-Windows-x64-update-identity.json') -Destination $verified
    "$((Get-FileHash -Algorithm SHA256 -LiteralPath $package).Hash.ToLowerInvariant())  $packageName" |
        Set-Content -LiteralPath ($package + '.sha256') -Encoding ascii
    $success = $true
    Write-Output $verified
} finally {
    if (-not $success) {
        if (Test-Path -LiteralPath $transaction) { Remove-Item -LiteralPath $transaction -Recurse -Force }
    } else {
        Remove-Item -LiteralPath $staging, $generated -Recurse -Force
    }
}
