cmake_minimum_required(VERSION 3.20)
project(FeatherBrowser LANGUAGES CXX C)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# Include directories
include_directories(
    ${CMAKE_CURRENT_SOURCE_DIR}/src
    ${CMAKE_CURRENT_SOURCE_DIR}/third_party/webview2
    ${CMAKE_CURRENT_SOURCE_DIR}/third_party/wil/include
    ${CMAKE_CURRENT_SOURCE_DIR}/third_party/simdjson
    ${CMAKE_CURRENT_SOURCE_DIR}/third_party/sqlite3
)

# Source files
set(FEATHER_SOURCES
    src/main.cpp
    src/Agent/AgentHost.cpp
    src/Agent/AgentNetwork.cpp
    src/Agent/AgentPairServer.cpp
    src/Extension/ExtensionLoader.cpp
    src/Sportly/SportlyWorkspace.cpp
    src/Storage/SqliteStore.cpp
    third_party/simdjson/simdjson.cpp
    third_party/sqlite3/sqlite3.c
)

add_executable(feather WIN32 ${FEATHER_SOURCES})

# MSVC Optimizations for minimal footprint (<400 KB) and max performance
if(MSVC)
    target_compile_options(feather PRIVATE
        $<$<COMPILE_LANGUAGE:CXX>:/O2 /Oi /Ot /GL /Gy /GR- /EHsc /W4 /permissive->
        $<$<COMPILE_LANGUAGE:C>:/O2 /Oi /Ot /GL /Gy /W3>
    )

    target_compile_definitions(feather PRIVATE
        UNICODE
        _UNICODE
        WIN32_LEAN_AND_MEAN
        NOMINMAX
        _CRT_SECURE_NO_WARNINGS
        SQLITE_DEFAULT_WAL_SYNCHRONOUS=1
        SQLITE_OMIT_LOAD_EXTENSION
        SQLITE_OMIT_DEPRECATED
        SQLITE_THREADSAFE=1
        SIMDJSON_DEVELOPMENT_CHECKS=0
    )

    target_link_options(feather PRIVATE
        /LTCG
        /OPT:REF
        /OPT:ICF
        /SUBSYSTEM:WINDOWS
    )
endif()

# System and bundled libraries
target_link_libraries(feather PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/third_party/webview2/WebView2LoaderStatic.lib
    winhttp.lib
    bcrypt.lib
    crypt32.lib
    shlwapi.lib
    psapi.lib
    user32.lib
    gdi32.lib
    ole32.lib
    shell32.lib
    advapi32.lib
    wtsapi32.lib
    ws2_32.lib
)
