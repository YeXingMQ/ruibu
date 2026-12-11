param(
    [Parameter(Mandatory)][string]$AppDirectory,
    [Parameter(Mandatory)][string]$Version,
    [string]$Icon = (Join-Path $PSScriptRoot 'RUIBU.ico'),
    [Parameter(Mandatory)][string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a three-part version, such as 1.1.1.' }
Add-Type -AssemblyName System.IO.Compression.FileSystem

$app = (Resolve-Path -LiteralPath $AppDirectory).Path
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
$iconPath = (Resolve-Path -LiteralPath $Icon).Path
$appIconEntry = 'resources/RUIBU.ico'
$outputPath = (Resolve-Path -LiteralPath $OutputDirectory).Path
$setup = Join-Path $outputPath "RUIBU-$Version-win64-Setup.exe"

foreach ($file in @('RUIBU.exe', 'resources/app.asar', 'libEGL.dll')) {
    if (!(Test-Path -LiteralPath (Join-Path $app $file) -PathType Leaf)) {
        throw "The unpacked Windows build is missing $file."
    }
}

$files = Get-ChildItem -LiteralPath $app -File -Recurse | Where-Object {
    $_.Extension -ne '.cmd' -and $_.Name -ne '使用说明.txt'
}
$suffix = [guid]::NewGuid().ToString('N')
$payload = Join-Path $outputPath "payload-$suffix.zip"
$metadata = Join-Path $outputPath "version-$suffix.cs"
try {
    $zip = [IO.Compression.ZipFile]::Open($payload, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($file in $files) {
            $relative = $file.FullName.Substring($app.Length + 1).Replace('\', '/')
            if ($relative -eq $appIconEntry) { continue }
            if ($relative -match '(^|/)(sync-data\.json(\.bak)?|smoke-result\.json|\.env)$') {
                throw "Local data must not be packaged: $relative"
            }
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file.FullName, $relative,
                [IO.Compression.CompressionLevel]::Fastest) | Out-Null
        }
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $iconPath, $appIconEntry,
            [IO.Compression.CompressionLevel]::Fastest) | Out-Null
    } finally {
        $zip.Dispose()
    }
    "[assembly: System.Reflection.AssemblyVersion(`"$Version.0`")]" |
        Set-Content -LiteralPath $metadata -Encoding ascii
    & $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 `
        /reference:System.Windows.Forms.dll /reference:System.Drawing.dll /reference:System.IO.Compression.dll `
        /reference:Microsoft.CSharp.dll "/win32icon:$iconPath" "/resource:$payload,RUIBU.Payload" `
        "/out:$setup" (Join-Path $PSScriptRoot 'Setup.cs') $metadata
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $setup -PathType Leaf)) {
        throw "Windows Setup build failed (exit code $LASTEXITCODE)."
    }
} finally {
    foreach ($file in @($payload, $metadata)) {
        if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
    }
}
Get-Item -LiteralPath $setup | Select-Object FullName, Length
