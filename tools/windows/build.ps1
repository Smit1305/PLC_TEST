$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    $signature = Get-AuthenticodeSignature -LiteralPath 'node_modules/node-win-x64/bin/node.exe'
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notlike '*OpenJS Foundation*') {
        throw 'Expected a signed OpenJS Windows runtime. Run npm ci in tools/windows first.'
    }
    node build.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Windows bridge build failed.' }

    $runtime = Get-Content -Raw -LiteralPath 'node_modules/node-win-x64/package.json' | ConvertFrom-Json
    $license = "build/node-v$($runtime.version)-LICENSE.txt"
    if (-not (Test-Path -LiteralPath $license)) {
        Invoke-WebRequest -UseBasicParsing -Uri "https://raw.githubusercontent.com/nodejs/node/v$($runtime.version)/LICENSE" -OutFile $license
    }
    $notices = foreach ($path in @('../../node_modules/modbus-serial/LICENSE', '../../node_modules/debug/LICENSE', '../../node_modules/ms/license.md')) {
        Get-Content -Raw -LiteralPath $path
    }
    Set-Content -Encoding UTF8 -LiteralPath 'build/NOTICES.txt' -Value $notices
    New-Item -ItemType Directory -Force -Path '../../downloads' | Out-Null
    Compress-Archive -LiteralPath @('build/PLC-Bridge.exe', 'START-HERE.txt', 'build/NOTICES.txt', $license) -DestinationPath '../../downloads/PLC-Bridge.zip' -Force
    Get-FileHash -Algorithm SHA256 -LiteralPath '../../downloads/PLC-Bridge.zip'
} finally {
    Pop-Location
}
