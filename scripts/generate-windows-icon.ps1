$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$generator = Join-Path $root 'scripts/generate-icons.js'
& node $generator
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
