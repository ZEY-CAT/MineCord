# Read-only confirmation for a signed package. Run SignTool verify before
# calling this helper; parsing ZIP/CMS identity is not signature verification.
function Assert-MineCordMsixIdentity {
    param(
        [Parameter(Mandatory)][string]$Package,
        [Parameter(Mandatory)][string]$Version,
        [Parameter(Mandatory)][string]$IdentityName,
        [Parameter(Mandatory)][string]$Publisher,
        [Parameter(Mandatory)][Security.Cryptography.X509Certificates.X509Certificate2]$ExpectedSigner
    )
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
            if ($identity.GetAttribute('Name') -cne $IdentityName -or $identity.GetAttribute('Publisher') -cne $Publisher -or
                $identity.GetAttribute('Version') -cne $Version -or $identity.GetAttribute('ProcessorArchitecture') -cne 'x64') {
                throw 'The signed package identity does not match the approved MineCord package.'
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
                    $ExpectedSigner.GetCertHashString([Security.Cryptography.HashAlgorithmName]::SHA256)) {
                throw 'The package is not signed by the exact approved MineCord signer.'
            }
        } finally {
            $stream.Dispose()
            $buffer.Dispose()
        }
    } finally { $zip.Dispose() }
}
