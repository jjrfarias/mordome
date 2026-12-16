param([string]$Package)
$ErrorActionPreference = 'Stop'
$work = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("MordomePrint-" + [guid]::NewGuid()))
if (!$Package) {
    $Package = "$work\webview.zip"
    Invoke-WebRequest 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.2903.40/microsoft.web.webview2.1.0.2903.40.nupkg' -OutFile $Package
}
if ((Get-FileHash $Package).Hash -ne 'EF128016DD1E51C59178C827ED5B8AA3322C57AFA8675D930F8109505542AD74') { throw 'Pacote WebView2 inválido.' }
Expand-Archive -LiteralPath $Package -DestinationPath "$work\sdk"
$out = New-Item -ItemType Directory -Path "$work\MordomeImpressoras"
Copy-Item "$work\sdk\lib\net462\Microsoft.Web.WebView2.Core.dll","$work\sdk\lib\net462\Microsoft.Web.WebView2.WinForms.dll","$work\sdk\runtimes\win-x64\native\WebView2Loader.dll","$work\sdk\LICENSE.txt","$work\sdk\NOTICE.txt" $out
& "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /codepage:65001 /nologo /target:winexe /platform:x64 "/out:$out\MordomeImpressoras.exe" "/r:$out\Microsoft.Web.WebView2.Core.dll" "/r:$out\Microsoft.Web.WebView2.WinForms.dll" /r:System.Web.Extensions.dll "$PSScriptRoot\Mordome.cs"
if ($LASTEXITCODE) { throw 'Compilação falhou.' }
Compress-Archive -Path $out.FullName -DestinationPath "$PSScriptRoot\..\..\public\print-agent\Mordome-Impressoras.zip" -Force
Write-Output $out.FullName
