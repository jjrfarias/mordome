param([string]$WixPackage)
$ErrorActionPreference = "Stop"
$dir = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("MordomeInstaller-" + [guid]::NewGuid()))
if (!$WixPackage) {
    $WixPackage = "$dir\wix.zip"
    Invoke-WebRequest 'https://api.nuget.org/v3-flatcontainer/wix/4.0.6/wix.4.0.6.nupkg' -OutFile $WixPackage
}
if ((Get-FileHash $WixPackage).Hash -ne 'A94DD42AE1FB56B32DA180E2173CEDA4F0D10B4C8871C5EE59ECB502131A1EB6') { throw 'Pacote WiX inválido.' }
Expand-Archive $WixPackage "$dir\wix"
Push-Location $dir
try {
    & "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /codepage:65001 /nologo /target:winexe /platform:x64 /optimize+ /out:MordomePrint.exe /r:System.Web.Extensions.dll /r:System.Net.Http.dll /r:System.Security.dll "$PSScriptRoot\MordomePrint.cs" "$PSScriptRoot\TicketLayout.cs"
    if ($LASTEXITCODE) { throw 'Falha ao compilar a central.' }
    dotnet --roll-forward Major "$dir\wix\tools\net6.0\any\wix.dll" build "$PSScriptRoot\Installer.wxs" -arch x64 -o MordomePrint.msi
    if ($LASTEXITCODE) { throw 'Falha ao gerar o MSI.' }
    Copy-Item MordomePrint.msi "$PSScriptRoot\..\..\public\print-agent\MordomePrint.msi"
} finally { Pop-Location }
