# scripts/setup_build_env.ps1
# Configures the shell environment variables for compiling Project Feather with MSVC C++20 and the local Windows SDK.

$root = (Resolve-Path "$PSScriptRoot\..").Path
$msvcBin = "C:\Program Files (x86)\Microsoft Visual Studio\18\BuildTools\VC\Tools\MSVC\14.50.35717\bin\Hostx64\x64"
$msvcInc = "C:\Program Files (x86)\Microsoft Visual Studio\18\BuildTools\VC\Tools\MSVC\14.50.35717\include"
$msvcLib = "C:\Program Files (x86)\Microsoft Visual Studio\18\BuildTools\VC\Tools\MSVC\14.50.35717\lib\x64"

$winsdk = "$root\.tools\winsdk"
$sdkInc = "$winsdk\sdk\include"
$sdkLib = "$winsdk\sdk\lib"

$includes = @(
    $msvcInc,
    "$sdkInc\ucrt",
    "$sdkInc\shared",
    "$sdkInc\um",
    "$sdkInc\winrt"
) -join ";"

$libs = @(
    $msvcLib,
    "$sdkLib\ucrt\x64",
    "$sdkLib\um\x64"
) -join ";"

$env:INCLUDE = $includes
$env:LIB = $libs
$env:PATH = "$msvcBin;$root\.tools\cmake\bin;" + $env:PATH

Write-Host "Build environment configured for MSVC C++20 x64." -ForegroundColor Green
