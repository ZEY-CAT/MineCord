[CmdletBinding(SupportsShouldProcess, ConfirmImpact='Medium')]
param(
    [Parameter(Mandatory, ParameterSetName='Enable')][switch] $Enable,
    [Parameter(Mandatory, ParameterSetName='Disable')][switch] $Disable
)

$ErrorActionPreference = 'Stop'
$scheme = 'com.onrender.minecord-8vg2'
$subkey = "Software\Classes\$scheme"
$markerName = 'MineCordStandalonePreview'
$markerValue = 'browser-sign-in-v1'
$root = [Microsoft.Win32.Registry]::CurrentUser
$app = Join-Path $PSScriptRoot 'minecord_standalone.exe'
if ($app -match '[%"\x00-\x1f]') {
    throw 'Move the extracted preview to a folder without percent signs before enabling browser sign-in.'
}
$command = '"{0}" --browser-auth-return "%1"' -f $app
$protocol = $root.OpenSubKey($subkey)
try {
    if ($null -ne $protocol) {
        $open = $protocol.OpenSubKey('shell\open\command')
        try {
            if ($protocol.GetValue($markerName) -cne $markerValue -or
                $null -eq $open -or $open.GetValue('') -ine $command) {
                throw 'A different installation or handler already owns this protocol. This script will not replace or remove it.'
            }
        } finally {
            if ($null -ne $open) { $open.Dispose() }
        }
        if ($Enable) {
            Write-Output 'MineCord Preview browser sign-in is already registered for this folder.'
            return
        }
    } elseif ($Disable) {
        Write-Output 'No current-user MineCord Preview browser sign-in registration was found.'
        return
    }
} finally {
    if ($null -ne $protocol) { $protocol.Dispose() }
}

if ($Disable) {
    if ($PSCmdlet.ShouldProcess($scheme, 'Remove this MineCord Preview protocol association for the current user')) {
        $root.DeleteSubKeyTree($subkey, $false)
    }
    return
}

if (!(Test-Path -LiteralPath $app -PathType Leaf) -or
    !(Test-Path -LiteralPath (Join-Path $PSScriptRoot 'data\flutter_assets') -PathType Container)) {
    throw 'Extract the complete MineCord Preview ZIP first. Run the script from the same folder as the executable.'
}
$existing = [Microsoft.Win32.Registry]::ClassesRoot.OpenSubKey($scheme)
if ($null -ne $existing) {
    $existing.Dispose()
    throw 'Windows already has a machine protocol association with this name. This script will not replace it.'
}
if ($PSCmdlet.ShouldProcess($scheme, 'Register this MineCord Preview executable for current-user browser return links')) {
    $entry = $root.CreateSubKey($subkey)
    try {
        $entry.SetValue('', 'URL:MineCord Preview sign-in')
        $entry.SetValue('URL Protocol', '')
        $entry.SetValue($markerName, $markerValue)
        $open = $entry.CreateSubKey('shell\open\command')
        try { $open.SetValue('', $command) } finally { $open.Dispose() }
    } finally {
        $entry.Dispose()
    }
    Write-Output 'Registered browser return links. Reopen MineCord Preview to use the browser sign-in choices when the server supports them.'
}
