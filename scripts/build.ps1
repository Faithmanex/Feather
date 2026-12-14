# scripts/build.ps1
# Compiles Project Feather using MSVC C++20 with maximum speed and size optimizations
#
# -Out lets a verification build go somewhere other than build\feather.exe, which
# matters when the browser is running and the executable is locked by Windows.

param([string]$Out = ".\build\feather.exe")

$ErrorActionPreference = "Stop"
$root = (Resolve-Path "$PSScriptRoot\..").Path
Set-Location $root

& "$PSScriptRoot\setup-agent-browser.ps1"

. "$PSScriptRoot\setup_build_env.ps1"

$buildDir = Join-Path $root "build"
if (-not (Test-Path $buildDir)) {
    New-Item -ItemType Directory -Path $buildDir | Out-Null
}

$msvcBin = "C:\Program Files (x86)\Microsoft Visual Studio\18\BuildTools\VC\Tools\MSVC\14.50.35717\bin\Hostx64\x64"
$cl = Join-Path $msvcBin "cl.exe"

$srcFiles = @(
    "src\main.cpp",
    "src\Agent\AgentHost.cpp",
    "src\Agent\AgentNetwork.cpp",
    "src\Agent\AgentPairServer.cpp",
    "src\Extension\ExtensionLoader.cpp",
    "src\Sportly\SportlyWorkspace.cpp",
    "src\Storage\SqliteStore.cpp",
    "third_party\simdjson\simdjson.cpp",
    "third_party\sqlite3\sqlite3.c"
)

$includes = @(
    "/Isrc",
    "/Ithird_party\webview2",
    "/Ithird_party\wil\include",
    "/Ithird_party\simdjson",
    "/Ithird_party\sqlite3"
)

$defines = @(
    "/DUNICODE",
    "/D_UNICODE",
    "/DWIN32_LEAN_AND_MEAN",
    "/DNOMINMAX",
    "/D_CRT_SECURE_NO_WARNINGS",
    "/DSQLITE_DEFAULT_WAL_SYNCHRONOUS=1",
    "/DSQLITE_OMIT_LOAD_EXTENSION",
    "/DSQLITE_OMIT_DEPRECATED",
    "/DSQLITE_THREADSAFE=1",
    "/DSQLITE_OMIT_PROGRESS_CALLBACK",
    "/DSQLITE_OMIT_EXPLAIN",
    "/DSQLITE_OMIT_AUTHORIZATION",
    "/DSQLITE_OMIT_AUTOINCREMENT",
    "/DSIMDJSON_DEVELOPMENT_CHECKS=0",
    "/DSIMDJSON_IMPLEMENTATION_ICELAKE=0",
    "/DSIMDJSON_IMPLEMENTATION_ARM64=0",
    "/DSIMDJSON_IMPLEMENTATION_PPC64=0"
)

# Aggressive MSVC flags for size and speed: /O2 /Os /GL /Gy /Gw /GR- /EHsc /permissive-
$cxxFlags = @(
    "/std:c++20",
    "/O2",
    "/Os",
    "/Oi",
    "/GL",
    "/Gy",
    "/Gw",
    "/GR-",
    "/EHsc",
    "/W4",
    "/permissive-",
    "/wd4100", # unreferenced formal parameter
    "/wd4458", # declaration hides class member
    "/wd4702"  # unreachable code
)

$outputExe = $Out

$linkLibs = @(
    "third_party\webview2\WebView2LoaderStatic.lib",
    "winhttp.lib",
    "bcrypt.lib",
    "crypt32.lib",
    "shlwapi.lib",
    "psapi.lib",
    "user32.lib",
    "gdi32.lib",
    "ole32.lib",
    "shell32.lib",
    "advapi32.lib",
    "wtsapi32.lib",
    "ws2_32.lib"
)

$linkFlags = @(
    "/link",
    "/LTCG",
    "/OPT:REF",
    "/OPT:ICF=5",
    "/SUBSYSTEM:WINDOWS"
)

Write-Host "=== Compiling Project Feather (feather.exe) ===" -ForegroundColor Cyan
$cmdArgs = $cxxFlags + $defines + $includes + $srcFiles + @("/Fe:$Out", "/Fo:.\build\\") + $linkFlags + $linkLibs

& $cl $cmdArgs

if ($LASTEXITCODE -eq 0 -and (Test-Path $outputExe)) {
    $exeSize = (Get-Item $outputExe).Length
    $exeSizeKb = [math]::Round($exeSize / 1024, 2)
    Write-Host ""
    Write-Host "Build Successful!" -ForegroundColor Green
    Write-Host "Output Binary: $outputExe" -ForegroundColor Green
    Write-Host "Binary Size: $exeSizeKb KB" -ForegroundColor Cyan
    if ($exeSizeKb -lt 400.0) {
        Write-Host "Binary KPI check passed (< 400 KB Target)!" -ForegroundColor Green
    } else {
        Write-Host "Binary size warning: exceeds 400 KB target." -ForegroundColor Yellow
    }
} else {
    Write-Host "Build Failed with exit code $LASTEXITCODE" -ForegroundColor Red
    exit 1
}

