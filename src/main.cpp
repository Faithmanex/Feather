#include <windows.h>
#include <string>
#include <memory>
#include <filesystem>
#include <fstream>
#include "Sportly/SportlyWorkspace.h"
#include "Storage/SqliteStore.h"

namespace Feather {

static std::ofstream g_log;

void Log(const std::string& msg) {
    if (!g_log.is_open()) {
        g_log.open("feather_debug.log", std::ios::out | std::ios::app);
    }
    if (g_log.is_open()) {
        g_log << msg << std::endl;
        g_log.flush();
    }
}

static LONG WINAPI FeatherCrashFilter(EXCEPTION_POINTERS* ep) {
    char buf[256];
    snprintf(buf, sizeof(buf), "CRASH! Code: 0x%08lX Address: 0x%p",
             ep->ExceptionRecord->ExceptionCode, ep->ExceptionRecord->ExceptionAddress);
    Log(buf);
    return EXCEPTION_CONTINUE_SEARCH;
}

} // namespace Feather

namespace {

constexpr wchar_t kClassName[] = L"SportlyMultiviewHost";

std::unique_ptr<Feather::SportlyWorkspace> g_workspace;

LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    switch (msg) {
        case WM_SIZE:
            if (g_workspace) {
                g_workspace->ResizeToParent();
                g_workspace->Layout();
            }
            return 0;
        case WM_MOVE:
            if (g_workspace) g_workspace->NotifyWindowMoved();
            return 0;
        case WM_ERASEBKGND: {
            HDC dc = reinterpret_cast<HDC>(wParam);
            RECT rc{};
            GetClientRect(hwnd, &rc);
            HBRUSH brush = CreateSolidBrush(RGB(10, 14, 19));
            FillRect(dc, &rc, brush);
            DeleteObject(brush);
            return 1;
        }
        case WM_SETFOCUS:
            if (g_workspace) SetFocus(g_workspace->GetHwnd());
            return 0;
        case WM_DESTROY:
            PostQuitMessage(0);
            return 0;
        default:
            return DefWindowProcW(hwnd, msg, wParam, lParam);
    }
}

} // namespace

int WINAPI wWinMain(HINSTANCE hInstance, HINSTANCE /*hPrevInstance*/, LPWSTR /*lpCmdLine*/, int /*nCmdShow*/) {
    SetUnhandledExceptionFilter(Feather::FeatherCrashFilter);
    HRESULT hrCo = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);

    wchar_t exePath[MAX_PATH]{};
    GetModuleFileNameW(nullptr, exePath, MAX_PATH);
    std::filesystem::path baseDir = std::filesystem::path(exePath).parent_path();
    if (baseDir.filename() == L"build") baseDir = baseDir.parent_path();
    SetCurrentDirectoryW(baseDir.c_str());

    auto store = std::make_shared<Feather::SqliteStore>();
    store->Open((baseDir / L"feather_store.db").wstring());

    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.style = CS_HREDRAW | CS_VREDRAW;
    wc.lpfnWndProc = WndProc;
    wc.hInstance = hInstance;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hbrBackground = nullptr;
    wc.lpszClassName = kClassName;
    if (!RegisterClassExW(&wc)) {
        if (SUCCEEDED(hrCo)) CoUninitialize();
        return 1;
    }

    HWND hwnd = CreateWindowExW(
        0, kClassName, L"Sportly Multiview",
        WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
        CW_USEDEFAULT, CW_USEDEFAULT, 1400, 900,
        nullptr, nullptr, hInstance, nullptr);
    if (!hwnd) {
        if (SUCCEEDED(hrCo)) CoUninitialize();
        return 1;
    }

    g_workspace = std::make_unique<Feather::SportlyWorkspace>(hwnd, store);
    ShowWindow(hwnd, SW_SHOWMAXIMIZED);
    UpdateWindow(hwnd);
    g_workspace->Show();
    SetForegroundWindow(hwnd);

    MSG msg{};
    while (GetMessageW(&msg, nullptr, 0, 0)) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }

    g_workspace.reset();
    store->Close();
    if (SUCCEEDED(hrCo)) CoUninitialize();
    return static_cast<int>(msg.wParam);
}
