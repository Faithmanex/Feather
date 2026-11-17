# scripts/bootstrap_dependencies.ps1
# Automates fetching and verifying third-party dependencies for Project Feather

$ErrorActionPreference = "Stop"
$root = Resolve-Path "$PSScriptRoot\.."
$thirdParty = Join-Path $root "third_party"
New-Item -ItemType Directory -Force -Path $thirdParty | Out-Null

Write-Host "=== Project Feather: Bootstrapping Dependencies ===" -ForegroundColor Cyan

# 1. WebView2 SDK
$wv2Dir = Join-Path $thirdParty "webview2"
if (-not (Test-Path "$wv2Dir\WebView2.h") -or -not (Test-Path "$wv2Dir\WebView2LoaderStatic.lib")) {
    Write-Host "[1/4] Fetching Microsoft.Web.WebView2 SDK..." -ForegroundColor Yellow
    New-Item -ItemType Directory -Force -Path $wv2Dir | Out-Null
    $wv2Pkg = Join-Path $wv2Dir "webview2.nupkg.zip"
    $wv2Url = "https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/1.0.2903.40"
    Invoke-WebRequest -Uri $wv2Url -OutFile $wv2Pkg
    
    $tempExtract = Join-Path $wv2Dir "temp_extract"
    tar.exe -xf $wv2Pkg -C $wv2Dir
    
    Copy-Item "$wv2Dir\build\native\include\WebView2.h" "$wv2Dir\WebView2.h" -Force
    Copy-Item "$wv2Dir\build\native\include\WebView2EnvironmentOptions.h" "$wv2Dir\WebView2EnvironmentOptions.h" -Force
    Copy-Item "$wv2Dir\build\native\x64\WebView2LoaderStatic.lib" "$wv2Dir\WebView2LoaderStatic.lib" -Force
    
    # Cleanup temp
    Remove-Item $wv2Pkg -Force -ErrorAction SilentlyContinue
    Remove-Item "$wv2Dir\build" -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item "$wv2Dir\lib" -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item "$wv2Dir\runtimes" -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item "$wv2Dir\package" -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item "$wv2Dir\*.nuspec" -Force -ErrorAction SilentlyContinue
    Remove-Item "$wv2Dir\[Content_Types].xml" -Force -ErrorAction SilentlyContinue
    Remove-Item "$wv2Dir\_rels" -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host "      WebView2 SDK installed successfully." -ForegroundColor Green
} else {
    Write-Host "[1/4] WebView2 SDK already present." -ForegroundColor Green
}

# 2. Microsoft WIL (Windows Implementation Libraries)
$wilDir = Join-Path $thirdParty "wil"
if (-not (Test-Path "$wilDir\include\wil\com.h")) {
    Write-Host "[2/4] Fetching Microsoft WIL..." -ForegroundColor Yellow
    New-Item -ItemType Directory -Force -Path $wilDir | Out-Null
    $wilZip = Join-Path $wilDir "wil.zip"
    $wilUrl = "https://github.com/microsoft/wil/archive/refs/tags/v1.0.240803.1.zip"
    Invoke-WebRequest -Uri $wilUrl -OutFile $wilZip
    tar.exe -xf $wilZip -C $wilDir
    $extractedFolder = Get-ChildItem -Path $wilDir -Filter "wil-*" | Select-Object -First 1
    if ($extractedFolder) {
        Move-Item "$($extractedFolder.FullName)\include" "$wilDir\include" -Force
        Remove-Item $extractedFolder.FullName -Recurse -Force
    }
    Remove-Item $wilZip -Force -ErrorAction SilentlyContinue
    Write-Host "      Microsoft WIL installed successfully." -ForegroundColor Green
} else {
    Write-Host "[2/4] Microsoft WIL already present." -ForegroundColor Green
}

# 3. simdjson
$simdDir = Join-Path $thirdParty "simdjson"
if (-not (Test-Path "$simdDir\simdjson.h") -or -not (Test-Path "$simdDir\simdjson.cpp")) {
    Write-Host "[3/4] Fetching simdjson (AVX2/SSE4.2)..." -ForegroundColor Yellow
    New-Item -ItemType Directory -Force -Path $simdDir | Out-Null
    $simdVer = "v3.11.3"
    Invoke-WebRequest -Uri "https://github.com/simdjson/simdjson/releases/download/$simdVer/simdjson.h" -OutFile "$simdDir\simdjson.h"
    Invoke-WebRequest -Uri "https://github.com/simdjson/simdjson/releases/download/$simdVer/simdjson.cpp" -OutFile "$simdDir\simdjson.cpp"
    Write-Host "      simdjson installed successfully." -ForegroundColor Green
} else {
    Write-Host "[3/4] simdjson already present." -ForegroundColor Green
}

# 4. SQLite3 Amalgamation
$sqliteDir = Join-Path $thirdParty "sqlite3"
if (-not (Test-Path "$sqliteDir\sqlite3.h") -or -not (Test-Path "$sqliteDir\sqlite3.c")) {
    Write-Host "[4/4] Fetching SQLite3 Amalgamation..." -ForegroundColor Yellow
    New-Item -ItemType Directory -Force -Path $sqliteDir | Out-Null
    $sqliteZip = Join-Path $sqliteDir "sqlite.zip"
    # Year 2024 / 2025 release: 3470200
    $sqliteUrl = "https://www.sqlite.org/2024/sqlite-amalgamation-3470200.zip"
    Invoke-WebRequest -Uri $sqliteUrl -OutFile $sqliteZip
    tar.exe -xf $sqliteZip -C $sqliteDir
    $extractedFolder = Get-ChildItem -Path $sqliteDir -Filter "sqlite-amalgamation-*" | Select-Object -First 1
    if ($extractedFolder) {
        Copy-Item "$($extractedFolder.FullName)\sqlite3.h" "$sqliteDir\sqlite3.h" -Force
        Copy-Item "$($extractedFolder.FullName)\sqlite3.c" "$sqliteDir\sqlite3.c" -Force
        Remove-Item $extractedFolder.FullName -Recurse -Force
    }
    Remove-Item $sqliteZip -Force -ErrorAction SilentlyContinue
    Write-Host "      SQLite3 Amalgamation installed successfully." -ForegroundColor Green
} else {
    Write-Host "[4/4] SQLite3 already present." -ForegroundColor Green
}

Write-Host "=== Dependencies Bootstrap Completed Successfully ===" -ForegroundColor Cyan
