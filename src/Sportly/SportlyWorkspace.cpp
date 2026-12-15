#include "Sportly/SportlyWorkspace.h"
#include "Sportly/SportlyUi.h"
#include "Sportly/SportlyBridge.h"
#include "Extension/ExtensionLoader.h"
#include "simdjson.h"

#include <wrl/client.h>
#include <wrl/event.h>
#include <dpapi.h>
#include <shellapi.h>
#include <wtsapi32.h>
#include <shlobj.h>
#include <sstream>
#include <fstream>
#include <iomanip>
#include <algorithm>
#include <filesystem>
#include <cstdio>
#include <cmath>
#include <cwchar>

using namespace Microsoft::WRL;

namespace Feather {
extern void Log(const std::string& msg);
}

namespace Feather {

namespace {

constexpr wchar_t kWorkspaceClass[] = L"FeatherSportlyWorkspace";

constexpr wchar_t kBrowserFlags[] =
    L"--disable-background-timer-throttling "
    L"--disable-backgrounding-occluded-windows "
    L"--disable-renderer-backgrounding "
    L"--disable-features=CalculateNativeWinOcclusion";

/**
 * agent-browser attaches to Feather's WebView2 environment through local CDP.
 * FEATHER_CDP_PORT can override the default when another app uses that port.
 */
std::wstring BrowserFlags(const std::wstring& proxyUrl = {}) {
    std::wstring flags = kBrowserFlags;
    wchar_t port[16]{};
    if (GetEnvironmentVariableW(L"FEATHER_CDP_PORT", port, 16) == 0 || !port[0])
        wcscpy_s(port, L"9333");
    flags += L" --remote-debugging-address=127.0.0.1 --remote-debugging-port=";
    flags += port;
    if (!proxyUrl.empty()) {
        flags += L" --proxy-server=" + proxyUrl;
        // Keep agent-panel's local backend and Feather's virtual host off the
        // proxy, so the AI dock still talks to this machine.
        flags += L" --proxy-bypass-list=127.0.0.1;localhost;feather.agent";
    }
    return flags;
}

std::string WideToUtf8(const std::wstring& w) {
    if (w.empty()) return {};
    int len = WideCharToMultiByte(CP_UTF8, 0, w.c_str(), static_cast<int>(w.size()), nullptr, 0, nullptr, nullptr);
    if (len <= 0) return {};
    std::string out(static_cast<size_t>(len), '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.c_str(), static_cast<int>(w.size()), out.data(), len, nullptr, nullptr);
    return out;
}

std::wstring Utf8ToWide(const std::string& s) {
    if (s.empty()) return {};
    int len = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), nullptr, 0);
    if (len <= 0) return {};
    std::wstring out(static_cast<size_t>(len), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), out.data(), len);
    return out;
}

std::string JsonEscape(const std::string& in) {
    std::string out;
    out.reserve(in.size() + 16);
    for (unsigned char c : in) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\b': out += "\\b"; break;
            case '\f': out += "\\f"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (c < 0x20) {
                    char buf[8];
                    std::snprintf(buf, sizeof(buf), "\\u%04x", c);
                    out += buf;
                } else {
                    out += static_cast<char>(c);
                }
        }
    }
    return out;
}

std::string JsonEscape(const std::wstring& w) {
    return JsonEscape(WideToUtf8(w));
}

std::string BytesToHex(const BYTE* data, DWORD size) {
    static const char* hex = "0123456789abcdef";
    std::string out;
    out.reserve(static_cast<size_t>(size) * 2);
    for (DWORD i = 0; i < size; ++i) {
        out += hex[(data[i] >> 4) & 0xF];
        out += hex[data[i] & 0xF];
    }
    return out;
}

std::vector<BYTE> HexToBytes(const std::string& hex) {
    std::vector<BYTE> out;
    if (hex.size() % 2 != 0) return out;
    out.reserve(hex.size() / 2);
    auto nib = [](char c) -> int {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return 10 + (c - 'a');
        if (c >= 'A' && c <= 'F') return 10 + (c - 'A');
        return -1;
    };
    for (size_t i = 0; i < hex.size(); i += 2) {
        int hi = nib(hex[i]);
        int lo = nib(hex[i + 1]);
        if (hi < 0 || lo < 0) return {};
        out.push_back(static_cast<BYTE>((hi << 4) | lo));
    }
    return out;
}

std::string ProtectSecret(const std::wstring& plain) {
    if (plain.empty()) return {};
    DATA_BLOB in{};
    in.pbData = reinterpret_cast<BYTE*>(const_cast<wchar_t*>(plain.data()));
    in.cbData = static_cast<DWORD>(plain.size() * sizeof(wchar_t));
    DATA_BLOB out{};
    if (!CryptProtectData(&in, L"FeatherSportlyAccount", nullptr, nullptr, nullptr,
                          CRYPTPROTECT_UI_FORBIDDEN, &out)) {
        return {};
    }
    std::string hex = BytesToHex(out.pbData, out.cbData);
    LocalFree(out.pbData);
    return "dpapi:" + hex;
}

std::wstring UnprotectSecret(const std::string& stored) {
    if (stored.empty()) return {};
    if (stored.rfind("dpapi:", 0) != 0) {
        // Legacy/plain value: accept it so old rows keep working.
        return Utf8ToWide(stored);
    }
    std::vector<BYTE> bytes = HexToBytes(stored.substr(6));
    if (bytes.empty()) return {};
    DATA_BLOB in{};
    in.pbData = bytes.data();
    in.cbData = static_cast<DWORD>(bytes.size());
    DATA_BLOB out{};
    if (!CryptUnprotectData(&in, nullptr, nullptr, nullptr, nullptr,
                            CRYPTPROTECT_UI_FORBIDDEN, &out)) {
        return {};
    }
    std::wstring result(reinterpret_cast<wchar_t*>(out.pbData), out.cbData / sizeof(wchar_t));
    LocalFree(out.pbData);
    return result;
}

std::wstring SiteUrl(const std::wstring& site) {
    if (site == L"betano") return L"https://www.betano.ng/";
    if (site == L"football") return L"https://www.football.com/ng/m";
    return L"https://www.sportybet.com/m";
}

std::wstring NormalizeUrl(const std::wstring& raw) {
    std::wstring url = raw;
    while (!url.empty() && iswspace(url.back())) url.pop_back();
    while (!url.empty() && iswspace(url.front())) url.erase(url.begin());
    if (url.empty()) return url;
    if (url.rfind(L"http://", 0) == 0 || url.rfind(L"https://", 0) == 0) return url;
    return L"https://" + url;
}

std::wstring AccountUrl(const SportlyAccount& account) {
    return account.startUrl.empty() ? SiteUrl(account.site) : NormalizeUrl(account.startUrl);
}

// Chromium's --proxy-server accepts scheme://host:port (or bare host:port),
// but not credentials embedded in the URL and not arbitrary text. Empty is
// valid and clears the proxy.
bool NormalizeProxy(const std::string& raw, std::string& out) {
    size_t a = 0, b = raw.size();
    while (a < b && isspace(static_cast<unsigned char>(raw[a]))) ++a;
    while (b > a && isspace(static_cast<unsigned char>(raw[b - 1]))) --b;
    std::string v = raw.substr(a, b - a);
    if (v.empty()) { out.clear(); return true; }
    for (unsigned char c : v) {
        if (c <= 0x20 || c == 0x7f || c == '@' || c == '"' || c == '\\' || c == '\'') return false;
    }
    std::string scheme = "http";
    std::string rest = v;
    auto sep = v.find("://");
    if (sep != std::string::npos) {
        scheme = v.substr(0, sep);
        for (char& c : scheme) c = static_cast<char>(tolower(static_cast<unsigned char>(c)));
        rest = v.substr(sep + 3);
    }
    if (scheme != "http" && scheme != "https" && scheme != "socks4" && scheme != "socks5") return false;
    if (rest.empty() || rest.find_first_of("/?#") != std::string::npos) return false;
    auto colon = rest.rfind(':');
    if (colon == std::string::npos || colon == 0 || colon + 1 >= rest.size()) return false;
    const std::string host = rest.substr(0, colon);
    const std::string port = rest.substr(colon + 1);
    if (host.empty() || port.size() > 5) return false;
    long portNumber = 0;
    for (char c : port) {
        if (c < '0' || c > '9') return false;
        portNumber = portNumber * 10 + (c - '0');
    }
    if (portNumber < 1 || portNumber > 65535) return false;
    out = scheme + "://" + rest;
    return true;
}

// Any Betano / Betanosports licensed locale on the Kaizen platform relays live
// clock/goal signals to SportyBet panels. betano.co.uk is a BVGroup white-label
// with a different feed and markup, so it is deliberately not listed here.
bool IsBetanoHost(const std::wstring& host) {
    static const wchar_t* kDomains[] = {
        L"betano.ng", L"betano.com", L"betano.com.gh", L"betano.com.mx",
        L"betano.ca", L"betano.pt", L"betano.de", L"betano.co", L"betano.pe",
        L"betano.cz", L"betano.dk", L"betano.bg", L"betano.bet.br", L"betano.bet.ar",
        L"betano.bet", L"betano.be", L"betano.ro", L"betano.gr", L"betano.it",
        L"betano.cl", L"betano.ec", L"betanosports.be", L"betanosports.com",
    };
    for (const wchar_t* domain : kDomains) {
        const std::wstring d(domain);
        if (host == d || (host.size() > d.size() && host.ends_with(L"." + d))) return true;
    }
    return false;
}

bool RectEmpty(const RECT& r) { return r.right <= r.left || r.bottom <= r.top; }

/**
 * Install the betting extension and navigate, keeping exactly one copy.
 *
 * WebView2 keys an unpacked extension by its folder path, so switching the
 * source folder (Desktop\Sportly -> Feather\extensions, or an old dist\
 * \unpacked build) installs a *second* extension with the same manifest name.
 * Both content scripts then run in the same page: each keeps its own log state
 * and they take turns painting the one #sbfb-log node, which is why a cleared
 * log comes back a few seconds later. Add first (same path is idempotent),
 * then remove every same-name copy except the one just added, and only then
 * navigate so the first document sees a single content script.
 */
void InstallBettingExtensionAndNavigate(
    const wil::com_ptr<ICoreWebView2Profile7>& profile,
    const wil::com_ptr<ICoreWebView2>& webView,
    const std::wstring& extensionPath,
    const std::wstring& navigationUrl) {
    auto navigate = [webView, navigationUrl]() {
        if (webView) webView->Navigate(navigationUrl.c_str());
    };

    HRESULT installHr = profile->AddBrowserExtension(
        extensionPath.c_str(),
        Callback<ICoreWebView2ProfileAddBrowserExtensionCompletedHandler>(
            [profile, webView, navigationUrl, navigate](HRESULT hr, ICoreWebView2BrowserExtension* extension) -> HRESULT {
                if (FAILED(hr) || !extension) {
                    Log("SportlyWorkspace: engine extension install failed hr=" + std::to_string(hr));
                    navigate();
                    return S_OK;
                }
                Log("SportlyWorkspace: engine extension installed");

                wil::unique_cotaskmem_string addedId;
                wil::unique_cotaskmem_string addedName;
                if (FAILED(extension->get_Id(&addedId)) || FAILED(extension->get_Name(&addedName)) ||
                    !addedId || !addedName) {
                    navigate();
                    return S_OK;
                }
                const std::wstring keepId = addedId.get();
                const std::wstring keepName = addedName.get();

                profile->GetBrowserExtensions(
                    Callback<ICoreWebView2ProfileGetBrowserExtensionsCompletedHandler>(
                        [navigate, keepId, keepName](HRESULT listHr, ICoreWebView2BrowserExtensionList* list) -> HRESULT {
                            std::vector<wil::com_ptr<ICoreWebView2BrowserExtension>> duplicates;
                            if (SUCCEEDED(listHr) && list) {
                                UINT32 count = 0;
                                list->get_Count(&count);
                                for (UINT32 i = 0; i < count; ++i) {
                                    wil::com_ptr<ICoreWebView2BrowserExtension> candidate;
                                    if (FAILED(list->GetValueAtIndex(i, candidate.put())) || !candidate) continue;
                                    wil::unique_cotaskmem_string id;
                                    wil::unique_cotaskmem_string name;
                                    if (FAILED(candidate->get_Id(&id)) || FAILED(candidate->get_Name(&name))) continue;
                                    if (keepName == name.get() && keepId != id.get()) {
                                        duplicates.push_back(std::move(candidate));
                                    }
                                }
                            }
                            if (duplicates.empty()) {
                                navigate();
                                return S_OK;
                            }
                            Log("SportlyWorkspace: removing " + std::to_string(duplicates.size()) +
                                " duplicate betting extension(s)");
                            auto remaining = std::make_shared<size_t>(duplicates.size());
                            for (auto& duplicate : duplicates) {
                                auto held = duplicate;
                                duplicate->Remove(
                                    Callback<ICoreWebView2BrowserExtensionRemoveCompletedHandler>(
                                        [navigate, remaining, held](HRESULT) -> HRESULT {
                                            (void)held;
                                            if (--*remaining == 0) navigate();
                                            return S_OK;
                                        }).Get());
                            }
                            return S_OK;
                        }).Get());
                return S_OK;
            }).Get());

    if (FAILED(installHr)) {
        Log("SportlyWorkspace: engine extension install request failed hr=" + std::to_string(installHr));
        navigate();
    }
}

} // namespace

SportlyWorkspace::SportlyWorkspace(HWND parent, std::shared_ptr<SqliteStore> store)
    : m_parent(parent), m_store(std::move(store)) {
    wchar_t exePath[MAX_PATH]{};
    GetModuleFileNameW(nullptr, exePath, MAX_PATH);
    std::filesystem::path base = std::filesystem::path(exePath).parent_path();
    if (base.filename() == L"build") base = base.parent_path();
    m_dataRoot = (base / L"feather_profile" / L"sportly").wstring();
    std::error_code ec;
    std::filesystem::create_directories(m_dataRoot, ec);

    // The agent host owns no browser logic: it forwards app commands here and
    // executes page commands through WebView2. Configured once, at construction.
    m_agentHost.SetRootDir(base.wstring());
    m_agentHost.SetAppHandler([this](const std::string& cmd, const std::string& args) {
        return HandleAgentCommand(cmd, args);
    });
}

SportlyWorkspace::~SportlyWorkspace() {
    m_pairServer.Stop();
    if (m_hwnd) WTSUnRegisterSessionNotification(m_hwnd);
    KillTimer(m_hwnd, kVpsTimer);
    SavePanelSession();
    for (auto& panel : m_panels) {
        if (panel && panel->controller) {
            panel->controller->Close();
            panel->controller = nullptr;
            panel->webView = nullptr;
        }
    }
    m_panels.clear();
    if (m_topController) { m_topController->Close(); m_topController = nullptr; m_topWebView = nullptr; }
    if (m_sideController) { m_sideController->Close(); m_sideController = nullptr; m_sideWebView = nullptr; }
    if (m_agentController) { m_agentController->Close(); m_agentController = nullptr; m_agentWebView = nullptr; }
}

bool SportlyWorkspace::Create() {
    if (m_hwnd) return true;

    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.style = CS_HREDRAW | CS_VREDRAW;
    wc.lpfnWndProc = &SportlyWorkspace::WndProc;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hbrBackground = nullptr;
    wc.lpszClassName = kWorkspaceClass;
    RegisterClassExW(&wc);

    m_hwnd = CreateWindowExW(
        0, kWorkspaceClass, L"Feather",
        WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
        0, 0, 0, 0, m_parent, nullptr, GetModuleHandleW(nullptr), this);

    if (!m_hwnd) {
        Log("SportlyWorkspace: failed to create child window");
        return false;
    }
    m_agentHost.SetDispatchWindow(m_hwnd);

    // Settings (persisted in the same SQLite store as the rest of Feather).
    auto flag = [this](const char* key, bool def) {
        return m_store ? m_store->GetConfig(std::string("sportly_mv_") + key, def ? "1" : "0") == "1" : def;
    };
    auto num = [this](const char* key, double def) {
        if (!m_store) return def;
        std::string v = m_store->GetConfig(std::string("sportly_mv_") + key, "");
        if (v.empty()) return def;
        try { return std::stod(v); } catch (...) { return def; }
    };
    m_settings.syncScroll = flag("sync_scroll", false);
    if (m_store) {
        std::string savedProxy = m_store->GetConfig("sportly_mv_proxy", "");
        std::string cleanProxy;
        if (!savedProxy.empty() && NormalizeProxy(savedProxy, cleanProxy))
            m_settings.proxyUrl = Utf8ToWide(cleanProxy);
    }
    if (m_settings.proxyUrl.empty()) {
        wchar_t envProxy[512]{};
        if (GetEnvironmentVariableW(L"FEATHER_PROXY", envProxy, 512) > 0) {
            std::string cleanProxy;
            if (NormalizeProxy(WideToUtf8(envProxy), cleanProxy) && !cleanProxy.empty())
                m_settings.proxyUrl = Utf8ToWide(cleanProxy);
        }
    }
    m_settings.directBet = flag("direct_bet", true);
    m_settings.autoLogin = flag("auto_login", true);
    m_settings.loadEngineExtension = flag("engine_ext", true);
    m_settings.maxStake = num("max_stake", 0.0);
    m_settings.minStake = num("min_stake", 0.0);
    m_settings.profitCap = num("profit_cap", 7000.0);
    m_settings.rebetEnabled = flag("rebet", false);
    m_settings.resetIntervalMs = static_cast<int>(num("reset_ms", 400.0));
    m_sideWidth = static_cast<int>(num("side_width", static_cast<double>(kSidebarWidth)));
    m_agentWidth = static_cast<int>(num("agent_width", static_cast<double>(kAgentWidth)));
    m_settings.autoRebet = flag("auto_reset", false);
    // The agent dock starts collapsed; once the user opens it, remember that
    // choice for the next launch.
    m_agentVisible = flag("agent_visible", false);

    if (m_store) {
        // The bundled SQLite is built with SQLITE_OMIT_AUTOINCREMENT. A table
        // created with the AUTOINCREMENT keyword by an older build has no
        // sqlite_sequence row and is rejected by stock sqlite3 tools, so make
        // sure the schema uses a plain INTEGER PRIMARY KEY.
        m_store->Execute(
            "CREATE TABLE IF NOT EXISTS sportly_accounts ("
            "id INTEGER PRIMARY KEY,"
            "label TEXT NOT NULL DEFAULT '',"
            "phone TEXT NOT NULL DEFAULT '',"
            "password TEXT NOT NULL DEFAULT '',"
            "site TEXT NOT NULL DEFAULT 'sportybet',"
            "enabled INTEGER NOT NULL DEFAULT 1,"
            "created_at TEXT DEFAULT CURRENT_TIMESTAMP"
            ");", {});

        DbResult schema = m_store->Query(
            "SELECT sql FROM sqlite_master WHERE type='table' AND name='sportly_accounts';", {});
        if (schema.success && schema.jsonResult.find("AUTOINCREMENT") != std::string::npos) {
            m_store->Execute("DROP TABLE IF EXISTS sportly_accounts_v2;", {});
            m_store->Execute(
                "CREATE TABLE sportly_accounts_v2 ("
                "id INTEGER PRIMARY KEY,"
                "label TEXT NOT NULL DEFAULT '',"
                "phone TEXT NOT NULL DEFAULT '',"
                "password TEXT NOT NULL DEFAULT '',"
                "site TEXT NOT NULL DEFAULT 'sportybet',"
                "enabled INTEGER NOT NULL DEFAULT 1,"
                "created_at TEXT DEFAULT CURRENT_TIMESTAMP"
                ");", {});
            m_store->Execute(
                "INSERT INTO sportly_accounts_v2 (id,label,phone,password,site,enabled,created_at) "
                "SELECT id,label,phone,password,site,enabled,created_at FROM sportly_accounts;", {});
            m_store->Execute("DROP TABLE sportly_accounts;", {});
            m_store->Execute("ALTER TABLE sportly_accounts_v2 RENAME TO sportly_accounts;", {});
            Log("SportlyWorkspace: migrated sportly_accounts off AUTOINCREMENT");
        }

        // Existing installations predate per-profile start URLs. SQLite reports
        // a harmless duplicate-column error on subsequent launches.
        m_store->Execute(
            "ALTER TABLE sportly_accounts ADD COLUMN url TEXT NOT NULL DEFAULT '';", {});

        if (m_store->GetConfig("sportly_mv_seeded", "0") != "1") {
            m_store->SetConfig("sportly_mv_seeded", "1");
            m_store->Execute("INSERT INTO sportly_accounts (label,phone,password,site) VALUES (?,?,?,?)",
                             {"SportyBet 1", "", "", "sportybet"});
            m_store->Execute("INSERT INTO sportly_accounts (label,phone,password,site) VALUES (?,?,?,?)",
                             {"Football.com 1", "", "", "football"});
        }
    }

    m_store->Execute("CREATE TABLE IF NOT EXISTS vps_runs (id INTEGER PRIMARY KEY, started_utc TEXT, finished_utc TEXT, status TEXT, duration_min INTEGER);", {});
    m_store->Execute("CREATE TABLE IF NOT EXISTS vps_checks (run_id INTEGER, seq INTEGER, utc TEXT, elapsed_ms INTEGER, disconnected INTEGER, ok INTEGER, detail TEXT);", {});
    m_store->Execute("UPDATE vps_runs SET status='incomplete' WHERE status='running';", {});
    WTSRegisterSessionNotification(m_hwnd, NOTIFY_FOR_THIS_SESSION);
    LoadAccounts();
    AddLog(L"Feather ready. Add an account, then open its panel.");

    EnsureEnvironment();
    return true;
}

void SportlyWorkspace::ResizeToParent() {
    if (!m_hwnd || !m_parent || IsIconic(m_parent)) return;
    RECT rc{};
    GetClientRect(m_parent, &rc);
    if (rc.right <= 0 || rc.bottom <= 0) return;
    RECT cur{};
    GetClientRect(m_hwnd, &cur);
    if (cur.right != rc.right || cur.bottom != rc.bottom) {
        SetWindowPos(m_hwnd, HWND_TOP, 0, 0, rc.right, rc.bottom,
                     SWP_NOACTIVATE | SWP_NOOWNERZORDER);
    }
}

void SportlyWorkspace::Show() {
    if (!Create()) return;
    m_visible = true;
    ResizeToParent();
    SetWindowPos(m_hwnd, HWND_TOP, 0, 0, 0, 0,
                 SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW | SWP_NOACTIVATE);
    EnsureEnvironment();
    Layout();
    if (m_envReady) RestorePanelSession();
    SetForegroundWindow(m_parent);
    SetFocus(m_hwnd);
    SendUiState();
}

LRESULT CALLBACK SportlyWorkspace::WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    SportlyWorkspace* self = reinterpret_cast<SportlyWorkspace*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
    if (msg == WM_NCCREATE) {
        auto cs = reinterpret_cast<CREATESTRUCTW*>(lParam);
        self = reinterpret_cast<SportlyWorkspace*>(cs->lpCreateParams);
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(self));
        if (self) self->m_hwnd = hwnd;
    }
    if (!self) return DefWindowProcW(hwnd, msg, wParam, lParam);
    return self->HandleMessage(msg, wParam, lParam);
}

LRESULT SportlyWorkspace::HandleMessage(UINT msg, WPARAM wParam, LPARAM lParam) {
    switch (msg) {
        case AgentHost::kNetworkResultMessage:
            AgentHost::DeliverNetworkResult(lParam);
            return 0;
        case AgentPairServer::kRequestMessage:
            m_pairServer.DeliverRequest(lParam, [this](const std::string& id,
                    const std::string& path, const std::string& body) {
                if (!m_agentWebView) {
                    m_pairServer.Complete(id, "{\"error\":\"Agent panel unavailable\"}");
                    return;
                }
                const std::string message = "{\"type\":\"agent:pair-request\",\"id\":\"" +
                    JsonEscape(id) + "\",\"path\":\"" + JsonEscape(path) +
                    "\",\"body\":\"" + JsonEscape(body) + "\"}";
                m_agentWebView->PostWebMessageAsJson(Utf8ToWide(message).c_str());
            });
            return 0;
        case WM_SIZE:
            Layout();
            return 0;
        case WM_ERASEBKGND: {
            HDC dc = reinterpret_cast<HDC>(wParam);
            RECT rc{};
            GetClientRect(m_hwnd, &rc);
            HBRUSH brush = CreateSolidBrush(RGB(10, 14, 19));
            FillRect(dc, &rc, brush);
            DeleteObject(brush);
            return 1;
        }
        case WM_WTSSESSION_CHANGE:
            if (wParam == WTS_REMOTE_DISCONNECT || wParam == WTS_CONSOLE_DISCONNECT) {
                if (!m_vpsDisconnected) {
                    m_vpsDisconnected = true;
                    if (!m_vpsRunning) HandleCommand("vps_start", "{\"auto\":true}", false);
                    VpsResult(true, "session disconnected");
                }
            } else if (wParam == WTS_REMOTE_CONNECT || wParam == WTS_CONSOLE_CONNECT) {
                if (m_vpsDisconnected) {
                    m_vpsDisconnected = false;
                    VpsResult(true, "session connected");
                    if (m_vpsRunning && m_vpsAuto) {
                        m_vpsRunning=false; m_vpsPending=false; KillTimer(m_hwnd,kVpsTimer);
                        m_store->Execute("UPDATE vps_runs SET status='finished',finished_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?",{std::to_string(m_vpsRunId)});
                        SendUiState();
                    }
                }
            }
            return 0;
        case WM_TIMER:
            if (wParam == kVpsTimer) { VpsTick(); return 0; }
            if (wParam == kSelfTestTimer) {
                KillTimer(m_hwnd, kSelfTestTimer);
                RunAgentSelfTest();
                return 0;
            }
            if (wParam == kLoginTimer) {
                KillTimer(m_hwnd, kLoginTimer);
                auto pending = m_pendingLogin;
                m_pendingLogin.clear();
                for (int64_t id : pending) {
                    SportlyAccount acct;
                    SportlyPanel* panel = FindPanel(id);
                    if (!panel || !FindAccount(panel->accountId, acct) || acct.phone.empty() || acct.password.empty()) continue;
                    std::string msg = std::string("{\"cmd\":\"fill_credentials\",\"manual\":") +
                                      (panel->manualLoginPending ? "true" : "false") +
                                      ",\"phone\":\"" + JsonEscape(acct.phone) +
                                      "\",\"password\":\"" + JsonEscape(acct.password) + "\"}";
                    SendToPanel(panel, msg);
                }
                return 0;
            }
            break;
        case WM_COMMAND:
            return 0;
        default:
            break;
    }
    return DefWindowProcW(m_hwnd, msg, wParam, lParam);
}

void SportlyWorkspace::EnsureEnvironment() {
    if (m_envReady || m_envCreating) return;
    m_envCreating = true;

    std::wstring panelsPath = m_dataRoot + L"\\profiles";
    std::error_code ec;
    std::filesystem::create_directories(panelsPath, ec);

    auto options = Make<CoreWebView2EnvironmentOptions>();
    options->put_AreBrowserExtensionsEnabled(TRUE);
    const std::wstring browserFlags = BrowserFlags(m_settings.proxyUrl);
    options->put_AdditionalBrowserArguments(browserFlags.c_str());
    if (!m_settings.proxyUrl.empty()) Log("SportlyWorkspace: WebView2 proxy enabled");

    HRESULT hr = CreateCoreWebView2EnvironmentWithOptions(
        nullptr, panelsPath.c_str(), options.Get(),
        Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
            [this](HRESULT result, ICoreWebView2Environment* env) -> HRESULT {
                m_envCreating = false;
                if (FAILED(result) || !env) {
                    Log("SportlyWorkspace: environment creation failed hr=" + std::to_string(result));
                    AddLog(L"WebView2 runtime unavailable for Multiview.");
                    return result;
                }
                m_environment = env;
                m_envReady = true;
                CleanupDeletedAccountProfiles();
                CreateUiControllers();
                CreateAgentController();
                RestorePanelSession();

                auto pending = m_pendingOpenAccounts;
                m_pendingOpenAccounts.clear();
                for (int64_t id : pending) {
                    SportlyAccount acct;
                    if (FindAccount(id, acct)) {
                        CreatePanel(acct, AccountUrl(acct));
                    }
                }
                if (m_pendingOpenAll) {
                    m_pendingOpenAll = false;
                    OpenAllAccounts();
                }
                SendUiState();
                return S_OK;
            }
        ).Get());

    if (FAILED(hr)) {
        m_envCreating = false;
        Log("SportlyWorkspace: CreateCoreWebView2EnvironmentWithOptions failed hr=" + std::to_string(hr));
        AddLog(L"Could not create the Multiview environment.");
    }
}

void SportlyWorkspace::CreateUiControllers() {
    if (!m_environment || !m_hwnd) return;
    if (!m_topController) CreateUiController(true);
    if (!m_sideController) CreateUiController(false);
}

void SportlyWorkspace::CreateUiController(bool topBar) {
    wil::com_ptr<ICoreWebView2Environment10> env10;
    if (FAILED(m_environment->QueryInterface(IID_PPV_ARGS(&env10))) || !env10) {
        AddLog(L"WebView2 runtime does not support isolated profiles.");
        return;
    }

    wil::com_ptr<ICoreWebView2ControllerOptions> options;
    if (FAILED(env10->CreateCoreWebView2ControllerOptions(&options)) || !options) return;
    options->put_ProfileName(L"feather_ui");
    options->put_IsInPrivateModeEnabled(FALSE);

    env10->CreateCoreWebView2ControllerWithOptions(
        m_hwnd, options.get(),
        Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
            [this, topBar](HRESULT result, ICoreWebView2Controller* controller) -> HRESULT {
                if (FAILED(result) || !controller) {
                    Log("SportlyWorkspace: UI controller creation failed");
                    return result;
                }
                wil::com_ptr<ICoreWebView2> webView;
                controller->get_CoreWebView2(&webView);

                wil::com_ptr<ICoreWebView2Settings> settings;
                if (webView && SUCCEEDED(webView->get_Settings(&settings)) && settings) {
                    settings->put_IsScriptEnabled(TRUE);
                    settings->put_IsWebMessageEnabled(TRUE);
                    // The deck controls are thin strips; a native Chromium dialog
                    // would be clipped and block the renderer. Auto-accept instead.
                    settings->put_AreDefaultScriptDialogsEnabled(FALSE);
                    settings->put_AreDefaultContextMenusEnabled(FALSE);
                    settings->put_AreDevToolsEnabled(TRUE);
                    settings->put_IsStatusBarEnabled(FALSE);
                }
                if (webView) {
                    webView->add_ScriptDialogOpening(
                        Callback<ICoreWebView2ScriptDialogOpeningEventHandler>(
                            [](ICoreWebView2* /*sender*/, ICoreWebView2ScriptDialogOpeningEventArgs* args) -> HRESULT {
                                if (args) args->Accept();
                                return S_OK;
                            }
                        ).Get(), nullptr);
                }
                controller->put_IsVisible(TRUE);
                OnUiControllerReady(topBar, controller, webView.get());
                return S_OK;
            }
        ).Get());
}

void SportlyWorkspace::OnUiControllerReady(bool topBar, ICoreWebView2Controller* controller, ICoreWebView2* webView) {
    if (topBar) {
        m_topController = controller;
        m_topWebView = webView;
    } else {
        m_sideController = controller;
        m_sideWebView = webView;
    }

    if (!webView) return;
    HookUiMessages(webView, topBar);
    // The deck is rendered from a string; resend state once the document is
    // ready so a view that finished loading after a panel change is not stale.
    webView->add_NavigationCompleted(
        Callback<ICoreWebView2NavigationCompletedEventHandler>(
            [this](ICoreWebView2* /*sender*/, ICoreWebView2NavigationCompletedEventArgs* /*args*/) -> HRESULT {
                SendUiState();
                return S_OK;
            }
        ).Get(), nullptr);
    LoadUiHtml(webView, topBar);
    Layout();
}

void SportlyWorkspace::HookUiMessages(ICoreWebView2* webView, bool topBar) {
    if (!webView) return;
    webView->add_WebMessageReceived(
        Callback<ICoreWebView2WebMessageReceivedEventHandler>(
            [this, topBar](ICoreWebView2* /*sender*/, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                wil::unique_cotaskmem_string raw;
                if (SUCCEEDED(args->get_WebMessageAsJson(&raw)) && raw) {
                    HandleUiMessage(topBar, WideToUtf8(raw.get()));
                }
                return S_OK;
            }
        ).Get(), nullptr);
}

void SportlyWorkspace::LoadUiHtml(ICoreWebView2* webView, bool topBar) {
    if (!webView) return;
    std::string html = GetSportlyUiHtml();
    const std::string marker = "__VIEW__";
    size_t pos = 0;
    while ((pos = html.find(marker, pos)) != std::string::npos) {
        html.replace(pos, marker.size(), topBar ? "top" : "side");
        pos += topBar ? 3 : 4;
    }
    std::wstring wide = Utf8ToWide(html);
    webView->NavigateToString(wide.c_str());
}

/* ------------------------------------------------------------------ agent */

void SportlyWorkspace::CreateAgentController() {
    if (!m_environment || !m_hwnd || m_agentController) return;

    wil::com_ptr<ICoreWebView2Environment10> env10;
    if (FAILED(m_environment->QueryInterface(IID_PPV_ARGS(&env10))) || !env10) {
        AddLog(L"The agent needs WebView2 isolated profiles.");
        return;
    }

    wil::com_ptr<ICoreWebView2ControllerOptions> options;
    if (FAILED(env10->CreateCoreWebView2ControllerOptions(&options)) || !options) return;
    // Its own profile, so the agent's settings and localStorage cannot collide
    // with the deck UI or with any betting account's cookies.
    options->put_ProfileName(L"feather_agent");
    options->put_IsInPrivateModeEnabled(FALSE);

    env10->CreateCoreWebView2ControllerWithOptions(
        m_hwnd, options.get(),
        Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
            [this](HRESULT result, ICoreWebView2Controller* controller) -> HRESULT {
                if (FAILED(result) || !controller) {
                    Log("SportlyWorkspace: agent controller creation failed");
                    return result;
                }
                wil::com_ptr<ICoreWebView2> webView;
                controller->get_CoreWebView2(&webView);

                wil::com_ptr<ICoreWebView2Settings> settings;
                if (webView && SUCCEEDED(webView->get_Settings(&settings)) && settings) {
                    settings->put_IsScriptEnabled(TRUE);
                    settings->put_IsWebMessageEnabled(TRUE);
                    settings->put_AreDefaultScriptDialogsEnabled(FALSE);
                    settings->put_AreDefaultContextMenusEnabled(FALSE);
                    settings->put_AreDevToolsEnabled(TRUE);
                    settings->put_IsStatusBarEnabled(FALSE);
                }
                controller->put_IsVisible(TRUE);
                OnAgentControllerReady(controller, webView.get());
                return S_OK;
            }).Get());
}

void SportlyWorkspace::OnAgentControllerReady(ICoreWebView2Controller* controller, ICoreWebView2* webView) {
    m_agentController = controller;
    m_agentWebView = webView;
    if (!webView) return;
    Log("SportlyWorkspace: agent panel ready");

    HookAgentMessages(webView);

    // Serve agent-panel/ from disk on a stable origin, so the panel can use ES
    // modules and real CSS files rather than one giant inline HTML string.
    wil::com_ptr<ICoreWebView2_3> wv3;
    if (SUCCEEDED(webView->QueryInterface(IID_PPV_ARGS(&wv3))) && wv3) {
        std::filesystem::path folder = std::filesystem::current_path() / L"agent-panel";
        wv3->SetVirtualHostNameToFolderMapping(
            L"feather.agent", folder.c_str(), COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_ALLOW);
    }

    webView->add_NavigationCompleted(
        Callback<ICoreWebView2NavigationCompletedEventHandler>(
            [this](ICoreWebView2* /*sender*/, ICoreWebView2NavigationCompletedEventArgs* /*args*/) -> HRESULT {
                SendUiState();
                return S_OK;
            }).Get(), nullptr);

    webView->Navigate(L"https://feather.agent/index.html");
    if (m_store && m_store->GetConfig("sportly_mv_agent_pair_enabled", "0") == "1") {
        m_pairServer.Start(m_hwnd);
    }
    Layout();

    // Diagnostics: FEATHER_AGENT_SELFTEST=1 evaluates a read-only snapshot on
    // the focused panel and logs the result, so the page-agent path can be
    // verified without clicking anything.
    if (GetEnvironmentVariableW(L"FEATHER_AGENT_SELFTEST", nullptr, 0) > 0) {
        SetTimer(m_hwnd, kSelfTestTimer, 8000, nullptr);
    }
}

void SportlyWorkspace::RunAgentSelfTest() {
    const int64_t id = m_focusId ? m_focusId : (m_panels.empty() ? 0 : m_panels.front()->panelId);
    if (!id) {
        Log("selftest: no panel open");
        return;
    }

    const std::string expr = "__bp.snapshot(20,200)";
    const std::string cdpParams = "{\"expression\":\"" + expr + "\",\"returnByValue\":true}";
    const std::string args = "{\"panelId\":" + std::to_string(id) +
                             ",\"method\":\"Runtime.evaluate\",\"params\":\"" + JsonEscape(cdpParams) + "\"}";

    m_agentHost.Call("cdp", args, [this, id](bool ok, const std::string& out) {
        Log("selftest panel " + std::to_string(id) + ": ok=" + (ok ? "1" : "0") +
            " bytes=" + std::to_string(out.size()));
        Log("selftest: " + out.substr(0, 240));

        // Input is the other half of the contract. A pointer move proves the
        // Input domain is reachable through WebView2's CDP without clicking
        // anything on the page.
        const std::string moveParams =
            "{\"type\":\"mouseMoved\",\"x\":5,\"y\":5,\"button\":\"none\",\"buttons\":0}";
        const std::string moveArgs = "{\"panelId\":" + std::to_string(id) +
                                     ",\"method\":\"Input.dispatchMouseEvent\",\"params\":\"" +
                                     JsonEscape(moveParams) + "\"}";
        m_agentHost.Call("cdp", moveArgs, [](bool moveOk, const std::string& moveOut) {
            Log("selftest input: ok=" + std::string(moveOk ? "1" : "0") + " " + moveOut.substr(0, 120));
        });

        // Zoom is how the agent compensates for a narrow dock. Fit to 1000 CSS
        // pixels and log the resulting zoom + width.
        const std::string zoomArgs =
            "{\"panelId\":" + std::to_string(id) + ",\"fit\":true,\"target\":1000}";
        m_agentHost.Call("set_zoom", zoomArgs, [this, id](bool zoomOk, const std::string& zoomOut) {
            Log("selftest zoom: ok=" + std::string(zoomOk ? "1" : "0") + " " + zoomOut.substr(0, 160));
            // Leave the user's view as it was; the probe is not a settings change.
            const std::string resetArgs = "{\"panelId\":" + std::to_string(id) + ",\"factor\":1}";
            m_agentHost.Call("set_zoom", resetArgs, [](bool resetOk, const std::string& resetOut) {
                Log("selftest zoom reset: ok=" + std::string(resetOk ? "1" : "0") + " " + resetOut.substr(0, 100));
            });
        });
    });
}

void SportlyWorkspace::HookAgentMessages(ICoreWebView2* webView) {
    if (!webView) return;
    webView->add_WebMessageReceived(
        Callback<ICoreWebView2WebMessageReceivedEventHandler>(
            [this](ICoreWebView2* /*sender*/, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                wil::unique_cotaskmem_string raw;
                if (SUCCEEDED(args->get_WebMessageAsJson(&raw)) && raw) {
                    HandleAgentMessage(WideToUtf8(raw.get()));
                }
                return S_OK;
            }).Get(), nullptr);
}

void SportlyWorkspace::HandleAgentMessage(const std::string& json) {
    simdjson::dom::parser parser;
    simdjson::dom::element doc;
    if (parser.parse(json).get(doc) != simdjson::SUCCESS) return;

    simdjson::dom::object obj;
    if (doc.get_object().get(obj) != simdjson::SUCCESS) return;

    std::string_view type;
    if (obj["cmd"].get_string().get(type) == simdjson::SUCCESS) {
        // The agent panel also carries its own resize handle, which speaks the
        // same command vocabulary as the docked UI views.
        HandleCommand(std::string(type), json, false);
        return;
    }
    if (obj["type"].get_string().get(type) != simdjson::SUCCESS) return;
    if (type == "agent:pair-result") {
        std::string_view id, result;
        if (obj["id"].get_string().get(id) == simdjson::SUCCESS &&
            obj["result"].get_string().get(result) == simdjson::SUCCESS) {
            m_pairServer.Complete(std::string(id), std::string(result));
        }
        return;
    }
    if (type != "agent") return;

    std::string id, tool, argsJson;
    std::string_view sv;
    if (obj["id"].get_string().get(sv) == simdjson::SUCCESS) id.assign(sv);
    if (obj["tool"].get_string().get(sv) == simdjson::SUCCESS) tool.assign(sv);
    // args is sent as a JSON *string* so it can be handed to the host intact.
    if (obj["args"].get_string().get(sv) == simdjson::SUCCESS) argsJson.assign(sv);

    m_agentHost.Call(tool, argsJson, [this, id](bool ok, const std::string& out) {
        SendAgentResult(id, ok, out);
    });
    if (tool == "ai_key_save" || tool == "ai_request") {
        Log("AgentHost: tool " + tool);
    } else {
        Log("AgentHost: tool " + tool + (argsJson.size() > 120 ? argsJson.substr(0, 120) + "…" : argsJson));
    }
}

void SportlyWorkspace::SendAgentResult(const std::string& id, bool ok, const std::string& json) {
    if (!m_agentWebView) return;
    std::string payload = "{\"type\":\"agent:result\",\"id\":\"" + JsonEscape(id) +
                          "\",\"ok\":" + (ok ? "true" : "false") +
                          ",\"result\":" + (json.empty() ? "null" : json) + "}";
    m_agentWebView->PostWebMessageAsJson(Utf8ToWide(payload).c_str());
}

void SportlyWorkspace::ToggleAgentPanel() {
    m_agentVisible = !m_agentVisible;
    if (m_agentController) m_agentController->put_IsVisible(m_agentVisible ? TRUE : FALSE);
    if (m_store) {
        m_store->SetConfig("sportly_mv_agent_visible", m_agentVisible ? "1" : "0");
    }
    Layout();
    SendUiState();
}

std::string SportlyWorkspace::HandleAgentCommand(const std::string& cmd, const std::string& argsJson) {
    simdjson::dom::parser parser;
    simdjson::dom::element doc;
    if (parser.parse(argsJson.empty() ? "{}" : argsJson).get(doc) != simdjson::SUCCESS) {
        return "{\"ok\":false,\"error\":\"arguments were not valid JSON\"}";
    }
    simdjson::dom::object args;
    if (doc.get_object().get(args) != simdjson::SUCCESS) {
        return "{\"ok\":false,\"error\":\"arguments must be an object\"}";
    }

    auto intArg = [&args](const char* key, int64_t dflt) {
        int64_t v = 0;
        return args[key].get_int64().get(v) == simdjson::SUCCESS ? v : dflt;
    };
    auto strArg = [&args](const char* key) {
        std::string out;
        std::string_view sv;
        if (args[key].get_string().get(sv) == simdjson::SUCCESS) out.assign(sv);
        return out;
    };

    if (cmd == "pair_status") {
        const std::string token = m_pairServer.Token();
        return "{\"enabled\":" + std::string(m_pairServer.Running() ? "true" : "false") +
               ",\"port\":8788,\"token\":\"" + JsonEscape(token) + "\"}";
    }
    if (cmd == "pair_enable") {
        bool enabled = false;
        if (args["enabled"].get_bool().get(enabled) != simdjson::SUCCESS)
            return "{\"ok\":false,\"error\":\"enabled must be true or false\"}";
        if (enabled && !m_pairServer.Start(m_hwnd))
            return "{\"ok\":false,\"error\":\"Could not start local pairing API on port 8788\"}";
        if (!enabled) m_pairServer.Stop();
        if (m_store) m_store->SetConfig("sportly_mv_agent_pair_enabled", enabled ? "1" : "0");
        return "{\"ok\":true,\"enabled\":" + std::string(enabled ? "true" : "false") + "}";
    }
    if (cmd == "accounts") return BuildAccountsJson();
    if (cmd == "settings") return BuildSettingsJson();

    if (cmd == "set_setting") {
        // Reuse the deck's own handler so the agent and the top strip cannot
        // drift apart. It also persists the value and re-applies panel rules.
        HandleCommand("set_setting", argsJson, false);
        return BuildSettingsJson();
    }
    if (cmd == "open_all") { OpenAllAccounts(); return "{\"ok\":true}"; }
    if (cmd == "toggle_agent") { ToggleAgentPanel(); return "{\"ok\":true}"; }

    if (cmd == "open_panel") {
        const int64_t accountId = intArg("accountId", 0);
        const std::string url = strArg("url");
        SportlyAccount acct;
        if (accountId > 0 && FindAccount(accountId, acct)) {
            CreatePanel(acct, url.empty() ? AccountUrl(acct) : Utf8ToWide(url));
            return "{\"ok\":true,\"mode\":\"account\"}";
        }
        if (url.rfind("http", 0) != 0) {
            return "{\"ok\":false,\"error\":\"open_panel needs a positive accountId or an http(s) url\"}";
        }
        // Ad-hoc panel: a negative id keeps its profile separate from every
        // account. Known betting hosts still get the right site tag so the
        // HUD/watcher extension is installed; unknown sites keep it off.
        SportlyAccount adhoc;
        adhoc.id = m_nextAdhocPanel--;
        const std::string labelArg = strArg("label");
        adhoc.label = Utf8ToWide(labelArg.empty() ? url : labelArg);
        std::string lowerUrl = url;
        for (char& c : lowerUrl) c = static_cast<char>(tolower(static_cast<unsigned char>(c)));
        if (lowerUrl.find("sportybet.com") != std::string::npos) adhoc.site = L"sportybet";
        else if (lowerUrl.find("betano.") != std::string::npos || lowerUrl.find("betanosports.") != std::string::npos) adhoc.site = L"betano";
        else if (lowerUrl.find("football.com") != std::string::npos) adhoc.site = L"football";
        else adhoc.site = L"adhoc";
        adhoc.startUrl = Utf8ToWide(url);
        CreatePanel(adhoc, adhoc.startUrl);
        return "{\"ok\":true,\"mode\":\"ad-hoc\"}";
    }

    if (cmd == "close_panel") {
        ClosePanel(intArg("panelId", 0));
        return "{\"ok\":true}";
    }

    if (cmd == "focus_panel") {
        const int64_t id = intArg("panelId", 0);
        if (!FindPanel(id)) return "{\"ok\":false,\"error\":\"no such panel\"}";
        m_focusId = id;
        m_agentHost.SetFocus(id);
        SendUiState();
        Layout();
        return "{\"ok\":true}";
    }

    if (cmd == "navigate") {
        const int64_t id = intArg("panelId", 0);
        const std::string url = strArg("url");
        if (url.rfind("http", 0) != 0) return "{\"ok\":false,\"error\":\"only http(s) urls\"}";
        SportlyPanel* panel = FindPanel(id);
        if (!panel) return "{\"ok\":false,\"error\":\"no such panel\"}";
        NavigatePanel(panel, Utf8ToWide(url));
        m_agentHost.SetFocus(id);
        return "{\"ok\":true}";
    }

    if (cmd == "reload_panel") {
        SportlyPanel* panel = FindPanel(intArg("panelId", 0));
        if (!panel || !panel->webView) return "{\"ok\":false,\"error\":\"no such panel\"}";
        panel->webView->Reload();
        return "{\"ok\":true}";
    }

    if (cmd == "go_back") {
        SportlyPanel* panel = FindPanel(intArg("panelId", 0));
        if (!panel || !panel->webView) return "{\"ok\":false,\"error\":\"no such panel\"}";
        // GoBack returns E_INVALIDARG when there is nothing to go back to.
        panel->webView->GoBack();
        return "{\"ok\":true}";
    }

    if (cmd == "reorder_panel") {
        ReorderPanel(intArg("panelId", 0), intArg("beforePanelId", 0));
        return "{\"ok\":true}";
    }

    if (cmd == "set_zoom") {
        SportlyPanel* panel = FindPanel(intArg("panelId", 0));
        if (!panel || !panel->controller) return "{\"ok\":false,\"error\":\"no such panel\"}";

        double factor = 0.0;
        const bool haveFactor = args["factor"].get_double().get(factor) == simdjson::SUCCESS;
        bool fit = false;
        args["fit"].get_bool().get(fit);
        const int64_t target = intArg("target", 1000);

        // Bounds are physical pixels; WebView2 zoom works on DIPs. The CSS
        // width a page sees is dipWidth / zoom, so fitting to a target width
        // is just dipWidth / target — no page round trip needed.
        RECT bounds{};
        if (FAILED(panel->controller->get_Bounds(&bounds))) {
            return "{\"ok\":false,\"error\":\"could not read the panel bounds\"}";
        }
        const UINT dpi = GetDpiForWindow(m_hwnd);
        const double scale = (dpi > 0 ? dpi : 96) / 96.0;
        const double dipWidth = (bounds.right - bounds.left) / (scale > 0 ? scale : 1.0);

        if (fit) {
            if (target <= 0) return "{\"ok\":false,\"error\":\"target must be a positive CSS width\"}";
            factor = dipWidth / static_cast<double>(target);
        }
        if (!(factor > 0.0)) {
            return "{\"ok\":false,\"error\":\"set_zoom needs a factor, or fit:true\"}";
        }
        // Fitting ten panels to 1000 CSS pixels each asks for ~0.35, which is
        // unreadable. Fit stays in a usable band and reports what it achieved.
        factor = fit ? std::clamp(factor, 0.5, 1.5) : std::clamp(factor, 0.25, 3.0);

        panel->controller->put_ZoomFactor(factor);
        panel->zoomFactor = factor;
        PushZoomToPanel(panel);

        std::ostringstream out;
        out << "{\"ok\":true,\"zoom\":" << factor
            << ",\"cssWidth\":" << static_cast<int>(dipWidth / factor) << "}";
        return out.str();
    }
    return {};
}

void SportlyWorkspace::NotifyWindowMoved() {
    if (m_topController) m_topController->NotifyParentWindowPositionChanged();
    if (m_sideController) m_sideController->NotifyParentWindowPositionChanged();
    if (m_agentController) m_agentController->NotifyParentWindowPositionChanged();
    for (auto& p : m_panels) {
        if (p && p->controller) p->controller->NotifyParentWindowPositionChanged();
    }
}

void SportlyWorkspace::Layout() {
    if (!m_hwnd) return;
    ResizeToParent();
    RECT rc{};
    GetClientRect(m_hwnd, &rc);
    int w = rc.right - rc.left;
    int h = rc.bottom - rc.top;
    if (w <= 0 || h <= 0) return;

    // The app is per-monitor DPI aware, so layout constants are physical
    // pixels. Scale them from 96dpi or the deck shrinks on a 125%/150% display.
    const UINT dpi = GetDpiForWindow(m_hwnd);
    const double s = (dpi > 0 ? dpi : 96) / 96.0;
    auto scaled = [s](int value) { return static_cast<int>(std::lround(value * s)); };

    int topH = std::min(scaled(kTopBarHeight), h);
    int sideW = std::min(scaled(m_sideWidth), std::max(scaled(200), w / 3));
    int agentW = (m_agentController && m_agentVisible)
                     ? std::min(scaled(m_agentWidth), std::max(scaled(280), w / 4))
                     : 0;

    {
        static int lastW = -1, lastH = -1, lastAgent = -1;
        if (w != lastW || h != lastH || agentW != lastAgent) {
            lastW = w; lastH = h; lastAgent = agentW;
            Log("Layout: client=" + std::to_string(w) + "x" + std::to_string(h) +
                " agentW=" + std::to_string(agentW) +
                " agentCtrl=" + (m_agentController ? "yes" : "no") +
                " visible=" + (m_agentVisible ? "yes" : "no"));
        }
    }

    if (m_topController) {
        RECT r{0, 0, w, topH};
        m_topController->put_Bounds(r);
        m_topController->put_IsVisible(TRUE);
    }
    if (m_sideController) {
        RECT r{0, topH, sideW, h};
        m_sideController->put_Bounds(r);
        m_sideController->put_IsVisible(TRUE);
    }
    if (m_agentController) {
        RECT r{w - agentW, topH, w, h};
        m_agentController->put_Bounds(r);
        m_agentController->put_IsVisible(agentW > 0 ? TRUE : FALSE);
    }

    RECT content{sideW, topH, w - agentW, h};
    if (RectEmpty(content)) return;

    size_t n = m_panels.size();
    if (n == 0) return;

    int cols = 1;
    int rows = 1;
    if (n == 1) { cols = 1; rows = 1; }
    else if (n == 2) { cols = 2; rows = 1; }
    else if (n == 3) { cols = 3; rows = 1; }
    else if (n == 4) { cols = 2; rows = 2; }
    else if (n <= 6) { cols = 3; rows = 2; }
    else if (n <= 8) { cols = 4; rows = 2; }
    else {
        cols = static_cast<int>(std::ceil(std::sqrt(static_cast<double>(n))));
        rows = static_cast<int>((n + cols - 1) / cols);
    }

    int contentW = content.right - content.left;
    int contentH = content.bottom - content.top;
    int minCell = 260;
    if (contentW / cols < minCell) {
        cols = std::max(1, contentW / minCell);
        rows = static_cast<int>((n + cols - 1) / cols);
    }

    for (size_t i = 0; i < n; ++i) {
        auto& panel = m_panels[i];
        if (!panel || !panel->controller) continue;
        int c = static_cast<int>(i % static_cast<size_t>(cols));
        int r = static_cast<int>(i / static_cast<size_t>(cols));
        int x1 = content.left + c * contentW / cols;
        int x2 = (c == cols - 1) ? content.right : content.left + (c + 1) * contentW / cols;
        int y1 = content.top + r * contentH / rows;
        int y2 = (r == rows - 1) ? content.bottom : content.top + (r + 1) * contentH / rows;
        RECT cell{x1, y1, x2, y2};
        panel->controller->put_Bounds(cell);
        panel->controller->put_IsVisible(TRUE);
        panel->controller->NotifyParentWindowPositionChanged();
    }
}

void SportlyWorkspace::LoadAccounts() {
    m_accounts.clear();
    if (!m_store) return;
    DbResult res = m_store->Query(
        "SELECT id,label,phone,password,site,url,enabled FROM sportly_accounts ORDER BY id ASC;", {});
    if (!res.success || res.jsonResult.empty()) return;

    simdjson::dom::parser parser;
    simdjson::padded_string padded(res.jsonResult);
    simdjson::dom::element doc;
    if (parser.parse(padded).get(doc) != simdjson::SUCCESS) return;
    simdjson::dom::array arr;
    if (doc.get_array().get(arr) != simdjson::SUCCESS) return;

    for (auto item : arr) {
        SportlyAccount acct;
        int64_t id = 0;
        if (item["id"].get_int64().get(id) == simdjson::SUCCESS) acct.id = id;
        std::string_view sv;
        if (item["label"].get_string().get(sv) == simdjson::SUCCESS) acct.label = Utf8ToWide(std::string(sv));
        if (item["phone"].get_string().get(sv) == simdjson::SUCCESS) acct.phone = Utf8ToWide(std::string(sv));
        if (item["password"].get_string().get(sv) == simdjson::SUCCESS) acct.password = UnprotectSecret(std::string(sv));
        if (item["site"].get_string().get(sv) == simdjson::SUCCESS) acct.site = Utf8ToWide(std::string(sv));
        if (item["url"].get_string().get(sv) == simdjson::SUCCESS) acct.startUrl = Utf8ToWide(std::string(sv));
        int64_t enabled = 1;
        if (item["enabled"].get_int64().get(enabled) == simdjson::SUCCESS) acct.enabled = enabled != 0;
        m_accounts.push_back(std::move(acct));
    }

}

void SportlyWorkspace::SaveAccount(const SportlyAccount& account, std::function<void(bool, int64_t)> onDone) {
    if (!m_store) { if (onDone) onDone(false, 0); return; }
    bool ok = false;
    int64_t id = account.id;
    std::string protectedPass = ProtectSecret(account.password);

    if (account.id > 0) {
        if (account.password.empty()) {
            SportlyAccount existing;
            if (FindAccount(account.id, existing)) protectedPass = ProtectSecret(existing.password);
        }
        DbResult r = m_store->Execute(
            "UPDATE sportly_accounts SET label=?,phone=?,password=?,site=?,url=?,enabled=? WHERE id=?;",
            {WideToUtf8(account.label), WideToUtf8(account.phone), protectedPass,
             WideToUtf8(account.site), WideToUtf8(AccountUrl(account)),
             account.enabled ? "1" : "0", std::to_string(account.id)});
        ok = r.success;
    } else {
        DbResult r = m_store->Execute(
            "INSERT INTO sportly_accounts (label,phone,password,site,url,enabled) VALUES (?,?,?,?,?,?);",
            {WideToUtf8(account.label), WideToUtf8(account.phone), protectedPass,
             WideToUtf8(account.site), WideToUtf8(AccountUrl(account)), account.enabled ? "1" : "0"});
        ok = r.success;
        id = r.lastInsertRowId;
    }

    if (ok) {
        LoadAccounts();
        SendUiState();
    }
    if (onDone) onDone(ok, id);
}

void SportlyWorkspace::DeleteAccount(int64_t id) {
    SportlyAccount account;
    if (!m_store || !FindAccount(id, account) ||
        std::find(m_deletingAccounts.begin(), m_deletingAccounts.end(), id) != m_deletingAccounts.end()) return;
    if (!m_envReady) { AddLog(L"Account deletion needs the browser to finish starting. Try again."); return; }
    m_deletingAccounts.push_back(id);
    std::vector<int64_t> panelIds;
    for (const auto& panel : m_panels) {
        if (panel && panel->accountId == id) panelIds.push_back(panel->panelId);
    }
    for (int64_t panelId : panelIds) {
        m_pendingLogin.erase(std::remove(m_pendingLogin.begin(), m_pendingLogin.end(), panelId), m_pendingLogin.end());
        ClosePanel(panelId);
    }
    m_pendingOpenAccounts.erase(std::remove(m_pendingOpenAccounts.begin(), m_pendingOpenAccounts.end(), id), m_pendingOpenAccounts.end());
    const std::wstring prefix = L"WV2Profile_acct_" + std::to_wstring(id);
    std::vector<std::wstring> profiles;
    std::error_code ec;
    const auto root = std::filesystem::path(m_dataRoot) / L"profiles" / L"EBWebView";
    for (const auto& entry : std::filesystem::directory_iterator(root, ec)) {
        const std::wstring name = entry.path().filename().wstring();
        if (name == prefix || name.rfind(prefix + L"_", 0) == 0)
            profiles.push_back(name.substr(11)); // Strip WV2Profile_, keep native profile name.
    }
    if (ec) {
        m_deletingAccounts.erase(std::remove(m_deletingAccounts.begin(), m_deletingAccounts.end(), id), m_deletingAccounts.end());
        AddLog(L"Could not inspect account browser data. Account retained; try deletion again.");
        return;
    }
    DeleteAccountProfiles(id, std::move(profiles));
}

void SportlyWorkspace::CleanupDeletedAccountProfiles() {
    // Only account-owned profiles with a strictly positive database ID qualify.
    // Ad-hoc views, UI/Agent profiles and all saved accounts remain untouched.
    const auto root = std::filesystem::path(m_dataRoot) / L"profiles" / L"EBWebView";
    std::error_code ec;
    if (!std::filesystem::exists(root, ec)) return;
    std::vector<std::wstring> orphaned;
    const std::wstring prefix = L"WV2Profile_acct_";
    for (const auto& entry : std::filesystem::directory_iterator(root, ec)) {
        const std::wstring name = entry.path().filename().wstring();
        if (name.rfind(prefix, 0) != 0) continue;
        const auto suffix = name.substr(prefix.size());
        const auto separator = suffix.find(L'_');
        const auto number = suffix.substr(0, separator);
        if (number.empty() || number.find_first_not_of(L"0123456789") != std::wstring::npos) continue;
        if (separator != std::wstring::npos &&
            (separator + 1 == suffix.size() || suffix.substr(separator + 1).find_first_not_of(L"0123456789") != std::wstring::npos)) continue;
        int64_t id = 0;
        try { id = std::stoll(number); } catch (...) { continue; }
        SportlyAccount account;
        if (id <= 0 || FindAccount(id, account)) continue;
        if (entry.is_symlink(ec) || !entry.is_directory(ec)) continue;
        orphaned.push_back(name.substr(11));
    }
    if (ec) { AddLog(L"Could not inspect old account profiles; cleanup will retry on next launch."); return; }
    if (!orphaned.empty()) DeleteAccountProfiles(0, std::move(orphaned));
}

void SportlyWorkspace::DeleteAccountProfiles(int64_t id, std::vector<std::wstring> profiles) {
    auto fail = [this, id]() {
        m_deletingAccounts.erase(std::remove(m_deletingAccounts.begin(), m_deletingAccounts.end(), id), m_deletingAccounts.end());
        AddLog(id == 0 ? L"Old account profile cleanup will retry on next launch." : L"Could not delete all account browser data. Account retained; try deletion again.");
    };
    if (profiles.empty()) {
        if (id == 0) { AddLog(L"Old deleted-account browser data cleared."); return; }
        const auto result = m_store->Execute("DELETE FROM sportly_accounts WHERE id=?;", {std::to_string(id)});
        if (!result.success) { fail(); return; }
        m_deletingAccounts.erase(std::remove(m_deletingAccounts.begin(), m_deletingAccounts.end(), id), m_deletingAccounts.end());
        LoadAccounts(); SavePanelSession(); SendUiState();
        SendToUi("{\"type\":\"toast\",\"message\":\"Account and browser data deleted\"}");
        return;
    }
    wil::com_ptr<ICoreWebView2Environment10> env;
    wil::com_ptr<ICoreWebView2ControllerOptions> options;
    if (FAILED(m_environment->QueryInterface(IID_PPV_ARGS(&env))) ||
        FAILED(env->CreateCoreWebView2ControllerOptions(&options))) { fail(); return; }
    options->put_ProfileName(profiles.back().c_str());
    profiles.pop_back();
    HRESULT hr = env->CreateCoreWebView2ControllerWithOptions(m_hwnd, options.get(),
        Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
            [this, id, profiles, fail](HRESULT status, ICoreWebView2Controller* raw) -> HRESULT {
                if (FAILED(status) || !raw) { fail(); return S_OK; }
                wil::com_ptr<ICoreWebView2Controller> controller = raw;
                controller->put_IsVisible(FALSE);
                wil::com_ptr<ICoreWebView2> view;
                wil::com_ptr<ICoreWebView2_13> view13;
                wil::com_ptr<ICoreWebView2Profile> profile;
                wil::com_ptr<ICoreWebView2Profile8> profile8;
                controller->get_CoreWebView2(&view);
                if (!view || FAILED(view->QueryInterface(IID_PPV_ARGS(&view13))) ||
                    FAILED(view13->get_Profile(&profile)) || FAILED(profile->QueryInterface(IID_PPV_ARGS(&profile8)))) {
                    controller->Close(); fail(); return S_OK;
                }
                HRESULT clear = profile8->ClearBrowsingDataAll(
                    Callback<ICoreWebView2ClearBrowsingDataCompletedHandler>(
                        [this, id, profiles, controller, profile8, fail](HRESULT cleared) -> HRESULT {
                            const HRESULT deleted = SUCCEEDED(cleared) ? profile8->Delete() : cleared;
                            controller->Close();
                            if (FAILED(deleted)) fail();
                            else DeleteAccountProfiles(id, profiles);
                            return S_OK;
                        }).Get());
                if (FAILED(clear)) { controller->Close(); fail(); }
                return S_OK;
            }).Get());
    if (FAILED(hr)) fail();
}

bool SportlyWorkspace::FindAccount(int64_t id, SportlyAccount& out) const {
    for (const auto& a : m_accounts) {
        if (a.id == id) { out = a; return true; }
    }
    return false;
}

SportlyPanel* SportlyWorkspace::FindPanel(int64_t panelId) {
    for (auto& p : m_panels) {
        if (p && p->panelId == panelId) return p.get();
    }
    return nullptr;
}

const SportlyPanel* SportlyWorkspace::FindPanel(int64_t panelId) const {
    for (const auto& p : m_panels) {
        if (p && p->panelId == panelId) return p.get();
    }
    return nullptr;
}

bool SportlyWorkspace::HasPanelForAccount(int64_t accountId) const {
    return std::any_of(m_panels.begin(), m_panels.end(), [accountId](const auto& panel) {
        return panel && panel->accountId == accountId;
    });
}

void SportlyWorkspace::OpenAllAccounts() {
    if (!m_envReady) {
        m_pendingOpenAll = true;
        EnsureEnvironment();
        return;
    }
    for (const auto& acct : m_accounts) {
        if (!acct.enabled) continue;
        if (!HasPanelForAccount(acct.id)) {
            CreatePanel(acct, AccountUrl(acct));
        }
    }
    if (!m_panels.empty()) m_focusId = m_panels.front()->panelId;
    SendUiState();
}

void SportlyWorkspace::OpenAccount(int64_t accountId) {
    SportlyAccount acct;
    if (!FindAccount(accountId, acct)) return;
    if (!m_envReady) {
        m_pendingOpenAccounts.push_back(accountId);
        EnsureEnvironment();
        return;
    }
    CreatePanel(acct, AccountUrl(acct));
}

void SportlyWorkspace::CreatePanel(const SportlyAccount& account, const std::wstring& url, std::function<void(bool)> onDone) {
    if (std::find(m_deletingAccounts.begin(), m_deletingAccounts.end(), account.id) != m_deletingAccounts.end()) return;
    if (!m_envReady) {
        m_pendingOpenAccounts.push_back(account.id);
        EnsureEnvironment();
        if (onDone) onDone(false);
        return;
    }
    wil::com_ptr<ICoreWebView2Environment10> env10;
    if (FAILED(m_environment->QueryInterface(IID_PPV_ARGS(&env10))) || !env10) {
        AddLog(L"Isolated profiles are not supported by this WebView2 runtime.");
        if (onDone) onDone(false);
        return;
    }

    wil::com_ptr<ICoreWebView2ControllerOptions> options;
    if (FAILED(env10->CreateCoreWebView2ControllerOptions(&options)) || !options) {
        if (onDone) onDone(false);
        return;
    }
    // SQLite may reuse a deleted row ID. Include login identity so a new
    // account can never inherit that row's cookies or authenticated session.
    uint64_t identity = 14695981039346656037ULL;
    const std::string profileIdentity = WideToUtf8(account.site) + "\n" + WideToUtf8(account.phone);
    for (unsigned char c : profileIdentity) {
        identity ^= c;
        identity *= 1099511628211ULL;
    }
    std::wstring profileName = L"acct_" + std::to_wstring(account.id) + L"_" + std::to_wstring(identity);
    options->put_ProfileName(profileName.c_str());
    options->put_IsInPrivateModeEnabled(FALSE);

    const int64_t accountId = account.id;
    const int64_t panelId = m_nextPanelId++;
    const std::wstring targetUrl = url.empty() ? AccountUrl(account) : url;
    const std::wstring site = account.site;
    const std::wstring label = account.label;

    env10->CreateCoreWebView2ControllerWithOptions(
        m_hwnd, options.get(),
        Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
            [this, panelId, accountId, targetUrl, site, label, onDone](HRESULT result, ICoreWebView2Controller* controller) -> HRESULT {
                if (FAILED(result) || !controller) {
                    AddLog(L"Could not open panel (WebView2 error).");
                    if (onDone) onDone(false);
                    return result;
                }

                if (std::find(m_deletingAccounts.begin(), m_deletingAccounts.end(), accountId) != m_deletingAccounts.end()) {
                    controller->Close(); if (onDone) onDone(false); return S_OK;
                }
                wil::com_ptr<ICoreWebView2> webView;
                controller->get_CoreWebView2(&webView);

                wil::com_ptr<ICoreWebView2Settings> settings;
                if (webView && SUCCEEDED(webView->get_Settings(&settings)) && settings) {
                    settings->put_IsScriptEnabled(TRUE);
                    settings->put_IsWebMessageEnabled(TRUE);
                    settings->put_AreDefaultScriptDialogsEnabled(TRUE);
                    settings->put_AreDefaultContextMenusEnabled(TRUE);
                    settings->put_AreDevToolsEnabled(TRUE);
                    settings->put_IsStatusBarEnabled(FALSE);
                }

                auto panel = std::make_unique<SportlyPanel>();
                panel->panelId = panelId;
                panel->accountId = accountId;
                panel->label = label;
                panel->site = site;
                panel->url = targetUrl;
                panel->title = targetUrl;
                panel->status = L"loading";
                panel->manualLoginPending = m_pendingManualLoginAccounts.erase(accountId) > 0;
                panel->controller = controller;
                panel->webView = webView;
                panel->index = static_cast<int>(m_panels.size());
                SportlyPanel* raw = panel.get();
                m_panels.push_back(std::move(panel));
                m_focusId = panelId;
                SavePanelSession();

                HookPanel(raw);
                m_agentHost.Attach(panelId, raw->webView.get(), WideToUtf8(label), WideToUtf8(site),
                                   WideToUtf8(targetUrl));
                bool navigateAfterExtension = false;
                if (m_settings.loadEngineExtension && site != L"adhoc") {
                    std::wstring root = ExtensionLoader::GetSportlyRoot();
                    std::wstring extPath;
                    if (!root.empty()) {
                        if (site == L"football") {
                            std::wstring candidates[] = {
                                root + L"\\football-goal-alert",
                                root + L"\\football-basic"
                            };
                            for (const auto& c : candidates) {
                                if (GetFileAttributesW((c + L"\\manifest.json").c_str()) != INVALID_FILE_ATTRIBUTES) {
                                    extPath = c;
                                    break;
                                }
                            }
                        }
                        if (extPath.empty()) extPath = ExtensionLoader::ResolveSportlyExtension();
                    }
                    if (!extPath.empty() && raw->webView) {
                        wil::com_ptr<ICoreWebView2_13> wv13;
                        wil::com_ptr<ICoreWebView2Profile> profile;
                        wil::com_ptr<ICoreWebView2Profile7> profile7;
                        if (SUCCEEDED(raw->webView->QueryInterface(IID_PPV_ARGS(&wv13))) && wv13 &&
                            SUCCEEDED(wv13->get_Profile(&profile)) && profile &&
                            SUCCEEDED(profile->QueryInterface(IID_PPV_ARGS(&profile7))) && profile7) {
                            auto navigationView = raw->webView;
                            std::wstring navigationUrl = targetUrl;
                            InstallBettingExtensionAndNavigate(profile7, navigationView, extPath, navigationUrl);
                            navigateAfterExtension = true;
                        }
                    }
                }

                if (!navigateAfterExtension) raw->webView->Navigate(targetUrl.c_str());
                Layout();
                SendUiState();
                if (onDone) onDone(true);
                return S_OK;
            }
        ).Get());
}

void SportlyWorkspace::HookPanel(SportlyPanel* panel) {
    if (!panel || !panel->webView) return;

    InjectBridge(panel->webView.get());

    const int64_t panelId = panel->panelId;
    panel->webView->add_WebMessageReceived(
        Callback<ICoreWebView2WebMessageReceivedEventHandler>(
            [this, panelId](ICoreWebView2* /*sender*/, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                SportlyPanel* p = FindPanel(panelId);
                if (!p) return S_OK;
                wil::unique_cotaskmem_string raw;
                if (SUCCEEDED(args->get_WebMessageAsJson(&raw)) && raw) {
                    HandlePanelMessage(p, WideToUtf8(raw.get()));
                }
                return S_OK;
            }
        ).Get(), nullptr);

    panel->webView->add_NavigationStarting(
        Callback<ICoreWebView2NavigationStartingEventHandler>(
            [this, panelId](ICoreWebView2* /*sender*/, ICoreWebView2NavigationStartingEventArgs* /*args*/) -> HRESULT {
                // Any navigation drops the document zoom back to 1.0; remember
                // that we are inside one so the reset is not mistaken for a
                // deliberate user zoom change. Read the factor here, while the
                // outgoing document still carries it, so the restore does not
                // depend on event ordering.
                if (SportlyPanel* p = FindPanel(panelId)) {
                    p->zoomNavigating = true;
                    // Only carry over a zoom from a document the user actually
                    // had loaded; a fresh document still reports a transient
                    // factor while it lays out.
                    if (p->ready && p->controller) {
                        double z = 1.0;
                        if (SUCCEEDED(p->controller->get_ZoomFactor(&z)) && z > 0.0) p->zoomFactor = z;
                    }
                }
                return S_OK;
            }
        ).Get(), &panel->tokenNavStarting);

    panel->webView->add_NavigationCompleted(
        Callback<ICoreWebView2NavigationCompletedEventHandler>(
            [this, panelId](ICoreWebView2* /*sender*/, ICoreWebView2NavigationCompletedEventArgs* args) -> HRESULT {
                SportlyPanel* p = FindPanel(panelId);
                if (!p) return S_OK;
                BOOL ok = FALSE;
                if (args) args->get_IsSuccess(&ok);
                if (!ok && p->webView && !p->retried) {
                    p->retried = true;
                    p->webView->Reload();
                    return S_OK;
                }
                if (ok) p->retried = false;
                if (ok && p->controller && p->zoomFactor > 0.0) {
                    // Re-apply the user's zoom to the freshly loaded document.
                    p->controller->put_ZoomFactor(p->zoomFactor);
                    PushZoomToPanel(p);
                    if (std::abs(p->zoomFactor - 1.0) > 1e-6) {
                        Log("SportlyWorkspace: zoom x" + std::to_string(p->zoomFactor) + " restored after navigation (panel " +
                            std::to_string(p->panelId) + ")");
                    }
                }
                p->zoomNavigating = false;
                p->zoomNavAt = GetTickCount64();
                OnPanelNavigationCompleted(p);
                return S_OK;
            }
        ).Get(), &panel->tokenNavCompleted);

    panel->webView->add_SourceChanged(
        Callback<ICoreWebView2SourceChangedEventHandler>(
            [this, panelId](ICoreWebView2* sender, ICoreWebView2SourceChangedEventArgs* /*args*/) -> HRESULT {
                if (SportlyPanel* p = FindPanel(panelId)) {
                    wil::unique_cotaskmem_string uri;
                    if (SUCCEEDED(sender->get_Source(&uri)) && uri) {
                        p->url = uri.get();
                        SavePanelSession();
                    }
                    SendUiState();
                }
                return S_OK;
            }
        ).Get(), &panel->tokenSourceChanged);

    panel->webView->add_DocumentTitleChanged(
        Callback<ICoreWebView2DocumentTitleChangedEventHandler>(
            [this, panelId](ICoreWebView2* sender, IUnknown* /*args*/) -> HRESULT {
                if (SportlyPanel* p = FindPanel(panelId)) {
                    wil::unique_cotaskmem_string title;
                    if (SUCCEEDED(sender->get_DocumentTitle(&title)) && title) p->title = title.get();
                    SendUiState();
                }
                return S_OK;
            }
        ).Get(), &panel->tokenTitleChanged);

    if (panel->controller) {
        double initialZoom = 1.0;
        if (SUCCEEDED(panel->controller->get_ZoomFactor(&initialZoom)) && initialZoom > 0.0) {
            panel->zoomFactor = initialZoom;
        }
        panel->controller->add_ZoomFactorChanged(
            Callback<ICoreWebView2ZoomFactorChangedEventHandler>(
                [this, panelId](ICoreWebView2Controller* sender, IUnknown* /*args*/) -> HRESULT {
                    if (SportlyPanel* p = FindPanel(panelId)) {
                        double zoom = 1.0;
                        if (SUCCEEDED(sender->get_ZoomFactor(&zoom)) && zoom > 0.0) {
                            // A navigation reset reports exactly 1.0; keep the
                            // user's factor and let NavigationCompleted restore
                            // it. Only a 1.0 that arrives with no navigation in
                            // flight (Ctrl+0) is a real user request.
                            const bool resetFromNavigation =
                                std::abs(zoom - 1.0) < 1e-9 &&
                                std::abs(p->zoomFactor - 1.0) > 1e-9 &&
                                (p->zoomNavigating ||
                                 (p->zoomNavAt != 0 &&
                                  GetTickCount64() - p->zoomNavAt < 2000));
                            if (!resetFromNavigation) {
                                const bool changed = std::abs(p->zoomFactor - zoom) > 1e-6;
                                p->zoomFactor = zoom;
                                if (changed && std::abs(zoom - 1.0) > 1e-6) {
                                    Log("SportlyWorkspace: zoom changed to x" + std::to_string(zoom) +
                                        " (panel " + std::to_string(p->panelId) + ")");
                                }
                                PushZoomToPanel(p);
                            }
                        }
                    }
                    return S_OK;
                }
            ).Get(), &panel->tokenZoomChanged);

        panel->controller->add_GotFocus(
            Callback<ICoreWebView2FocusChangedEventHandler>(
                [this, panelId](ICoreWebView2Controller* /*sender*/, IUnknown* /*args*/) -> HRESULT {
                    if (SportlyPanel* p = FindPanel(panelId)) {
                        m_focusId = p->panelId;
                        SendUiState();
                    }
                    return S_OK;
                }
            ).Get(), nullptr);
    }
}

void SportlyWorkspace::InjectBridge(ICoreWebView2* webView) {
    if (!webView) return;
    webView->AddScriptToExecuteOnDocumentCreated(GetSportlyBridgeScript(), nullptr);
}

void SportlyWorkspace::OnPanelNavigationCompleted(SportlyPanel* panel) {
    if (!panel) return;

    // A freshly created WebView2 profile can land on about:blank (or a failed
    // load) before the extension settles. Recover once to the account's site.
    if (panel->url == L"about:blank" || panel->url.empty()) {
        SportlyAccount acct;
        if (panel->webView && !panel->retried && FindAccount(panel->accountId, acct)) {
            panel->retried = true;
            std::wstring target = AccountUrl(acct);
            panel->url = target;
            panel->status = L"loading";
            panel->webView->Navigate(target.c_str());
            SendUiState();
            return;
        }
    }

    panel->ready = true;
    panel->status = L"online";
    ApplyRulesToPanel(panel);
    m_agentHost.UpdateMeta(panel->panelId, WideToUtf8(panel->url), WideToUtf8(panel->title));

    SportlyAccount acct;
    if ((panel->manualLoginPending || m_settings.autoLogin) &&
        FindAccount(panel->accountId, acct) && !acct.phone.empty() && !acct.password.empty()) {
        if (std::find(m_pendingLogin.begin(), m_pendingLogin.end(), panel->panelId) == m_pendingLogin.end())
            m_pendingLogin.push_back(panel->panelId);
        SetTimer(m_hwnd, kLoginTimer, 1300, nullptr);
    }
    SendUiState();
}

void SportlyWorkspace::MaybeAutoLogin(SportlyPanel* panel) {
    if (!panel) return;
    SportlyAccount acct;
    if (!FindAccount(panel->accountId, acct)) return;
    if (acct.phone.empty() || acct.password.empty()) return;
    std::string msg = std::string("{\"cmd\":\"fill_credentials\",\"manual\":") +
                      (panel->manualLoginPending ? "true" : "false") +
                      ",\"phone\":\"" + JsonEscape(acct.phone) +
                      "\",\"password\":\"" + JsonEscape(acct.password) + "\"}";
    SendToPanel(panel, msg);
}

void SportlyWorkspace::FillLogin(SportlyPanel* panel) {
    if (!panel) return;
    SportlyAccount acct;
    if (!FindAccount(panel->accountId, acct) || acct.phone.empty() || acct.password.empty()) {
        AddLog(panel->label + L": save login credentials for this account first.");
        return;
    }
    panel->manualLoginPending = true;
    m_pendingLogin.erase(std::remove(m_pendingLogin.begin(), m_pendingLogin.end(), panel->panelId),
                         m_pendingLogin.end());
    // Start on the site's mobile entry page so Login is reachable from any panel page.
    if (panel->webView) {
        const bool football = acct.site == L"football";
        panel->webView->Navigate(football ? L"https://www.football.com/ng/m/" :
                                           L"https://www.sportybet.com/ng/m/");
    }

}

void SportlyWorkspace::ApplyRulesToPanel(SportlyPanel* panel) {
    if (!panel) return;
    std::ostringstream ss;
    ss << "{\"cmd\":\"set_rules\",\"rules\":{"
       << "\"label\":\"" << JsonEscape(panel->label) << "\","
       << "\"directBet\":" << (m_settings.directBet ? "true" : "false")
       << ",\"maxStake\":" << m_settings.maxStake
       << ",\"minStake\":" << m_settings.minStake
       << ",\"profitCap\":" << m_settings.profitCap
       << ",\"rebetEnabled\":" << (m_settings.rebetEnabled ? "true" : "false")
       << ",\"autoReset\":" << (m_settings.autoRebet ? "true" : "false")
       << ",\"resetIntervalMs\":" << m_settings.resetIntervalMs
       << "}}";
    SendToPanel(panel, ss.str());
}

void SportlyWorkspace::PushZoomToPanel(SportlyPanel* panel) {
    if (!panel) return;
    double z = panel->zoomFactor;
    if (!(z > 0.0)) z = 1.0;
    std::ostringstream ss;
    ss << "{\"cmd\":\"set_zoom\",\"zoom\":" << z << "}";
    SendToPanel(panel, ss.str());
}

void SportlyWorkspace::SavePanelSession() {
    if (!m_store || !m_sessionRestored || m_restoringPanels) return;
    std::ostringstream session;
    session << "[";
    bool first = true;
    for (const auto& panel : m_panels) {
        if (!panel) continue;
        if (!first) session << ",";
        first = false;
        session << "{\"id\":" << panel->accountId
                << ",\"url\":\"" << JsonEscape(panel->url) << "\"}";
    }
    session << "]";
    m_store->SetConfig("sportly_mv_open_panels", session.str());
}

void SportlyWorkspace::RestorePanelSession() {
    if (m_sessionRestored || !m_envReady) return;
    m_sessionRestored = true;
    if (!m_store) return;
    std::vector<std::pair<SportlyAccount, std::wstring>> restore;
    try {
        simdjson::ondemand::parser parser;
        simdjson::padded_string saved(m_store->GetConfig("sportly_mv_open_panels", "[]"));
        simdjson::ondemand::document doc;
        if (parser.iterate(saved).get(doc)) return;
        simdjson::ondemand::array panels;
        if (doc.get_array().get(panels)) return;
        for (auto item : panels) {
            int64_t id = 0;
            if (item["id"].get_int64().get(id)) continue;
            SportlyAccount account;
            if (!FindAccount(id, account)) continue;
            std::string_view url;
            std::wstring target = AccountUrl(account);
            if (!item["url"].get_string().get(url) &&
                (url.starts_with("https://") || url.starts_with("http://"))) {
                target = Utf8ToWide(std::string(url));
            }
            restore.emplace_back(account, target);
        }
    } catch (...) { return; }
    // Keep the complete snapshot until all asynchronous opens finish.
    m_restoringPanels = restore.size();
    for (const auto& entry : restore) {
        CreatePanel(entry.first, entry.second, [this](bool) {
            if (m_restoringPanels) --m_restoringPanels;
            SavePanelSession();
        });
    }
}

void SportlyWorkspace::ClosePanel(int64_t panelId) {
    for (auto it = m_panels.begin(); it != m_panels.end(); ++it) {
        if (*it && (*it)->panelId == panelId) {
            if ((*it)->controller) {
                (*it)->controller->Close();
                (*it)->controller = nullptr;
                (*it)->webView = nullptr;
            }
            m_agentHost.Detach(panelId);
            m_panels.erase(it);
            break;
        }
    }
    if (m_focusId == panelId) {
        m_focusId = m_panels.empty() ? 0 : m_panels.front()->panelId;
    }
    Layout();
    SavePanelSession();
    SendUiState();
}

void SportlyWorkspace::MovePanel(int64_t panelId, int direction) {
    auto it = std::find_if(m_panels.begin(), m_panels.end(), [panelId](const auto& p) { return p && p->panelId == panelId; });
    if (it == m_panels.end()) return;
    size_t index = static_cast<size_t>(std::distance(m_panels.begin(), it));
    if ((direction < 0 && index == 0) || (direction > 0 && index + 1 >= m_panels.size())) return;
    std::swap(m_panels[index], m_panels[direction < 0 ? index - 1 : index + 1]);
    Layout(); SavePanelSession(); SendUiState();
}

void SportlyWorkspace::ReorderPanel(int64_t panelId, int64_t beforePanelId) {
    if (panelId == beforePanelId) return;
    auto source = std::find_if(m_panels.begin(), m_panels.end(), [panelId](const auto& p) { return p && p->panelId == panelId; });
    auto target = std::find_if(m_panels.begin(), m_panels.end(), [beforePanelId](const auto& p) { return p && p->panelId == beforePanelId; });
    if (source == m_panels.end() || target == m_panels.end()) return;
    size_t sourceIndex = static_cast<size_t>(std::distance(m_panels.begin(), source));
    size_t targetIndex = static_cast<size_t>(std::distance(m_panels.begin(), target));
    auto moving = std::move(m_panels[sourceIndex]);
    m_panels.erase(m_panels.begin() + sourceIndex);
    if (sourceIndex < targetIndex) --targetIndex;
    m_panels.insert(m_panels.begin() + targetIndex, std::move(moving));
    Layout(); SavePanelSession(); SendUiState();
}

void SportlyWorkspace::NavigatePanel(SportlyPanel* panel, const std::wstring& url) {
    if (!panel || !panel->webView) return;
    std::wstring normalized = NormalizeUrl(url);
    if (normalized.empty()) return;
    panel->url = normalized;
    panel->status = L"loading";
    panel->ready = false;
    panel->webView->Navigate(normalized.c_str());
}

void SportlyWorkspace::ApplyUrlToAll(const std::wstring& url) {
    std::wstring normalized = NormalizeUrl(url);
    if (normalized.empty()) return;
    for (auto& p : m_panels) NavigatePanel(p.get(), normalized);
    SendUiState();
}

void SportlyWorkspace::ReloadAll() {
    for (auto& p : m_panels) {
        if (p && p->webView) {
            if (p->controller) {
                double zoom = 1.0;
                if (SUCCEEDED(p->controller->get_ZoomFactor(&zoom)) && zoom > 0.0) p->zoomFactor = zoom;
            }
            p->status = L"loading";
            p->ready = false;
            p->webView->Reload();
        }
    }
    SendUiState();
}

void SportlyWorkspace::FillAll() {
    for (auto& p : m_panels) FillLogin(p.get());
    AddLog(L"Opening login for all panels.");
}

void SportlyWorkspace::BroadcastBet(const std::string& action) {
    for (auto& p : m_panels) {
        if (action == "place") {
            std::ostringstream ss;
            ss << "{\"cmd\":\"place_bet\",\"rules\":{\"label\":\"" << JsonEscape(p->label)
               << "\",\"directBet\":" << (m_settings.directBet ? "true" : "false") << "}}";
            m_betSentAt[p->panelId] = GetTickCount64();
            SendToPanel(p.get(), ss.str());
        } else {
            SendToPanel(p.get(), "{\"cmd\":\"" + action + "\"}");
        }
    }
}

void SportlyWorkspace::HandleUiMessage(bool topBar, const std::string& json) {
    (void)topBar;
    try {
        simdjson::ondemand::parser parser;
        simdjson::padded_string padded(json);
        simdjson::ondemand::document doc;
        if (parser.iterate(padded).get(doc) != simdjson::SUCCESS) return;

        std::string_view cmd;
        if (doc["cmd"].get_string().get(cmd) != simdjson::SUCCESS) return;
        HandleCommand(std::string(cmd), json, topBar);
    } catch (...) {
        Log("SportlyWorkspace: UI message parse failed");
    }
}

void SportlyWorkspace::HandleCommand(const std::string& cmd, const std::string& json, bool fromTopBar) {
    (void)fromTopBar;
    simdjson::ondemand::parser parser;
    simdjson::padded_string padded(json);
    simdjson::ondemand::document doc;
    if (parser.iterate(padded).get(doc) != simdjson::SUCCESS) return;

    auto getInt = [&doc](const char* key, int64_t def) {
        int64_t v = def;
        if (doc[key].get_int64().get(v) != simdjson::SUCCESS) return def;
        return v;
    };
    auto getStr = [&doc](const char* key, std::wstring def) {
        std::string_view sv;
        if (doc[key].get_string().get(sv) != simdjson::SUCCESS) return def;
        return Utf8ToWide(std::string(sv));
    };
    auto getBool = [&doc](const char* key, bool def) {
        bool v = def;
        if (doc[key].get_bool().get(v) != simdjson::SUCCESS) return def;
        return v;
    };
    auto getNum = [&doc](const char* key, double def) {
        double v = def;
        if (doc[key].get_double().get(v) != simdjson::SUCCESS) return def;
        return v;
    };

    if (cmd == "vps_start") {
        if (!m_vpsRunning && m_store) {
            m_vpsAuto = getBool("auto", false);
            m_vpsMinutes = m_vpsAuto ? 0 : static_cast<int>(std::clamp<int64_t>(getInt("minutes", 60), 5, 60));
            m_vpsSequence = 0; m_vpsStarted = GetTickCount64(); m_vpsPending = false;
            auto r = m_store->Execute("INSERT INTO vps_runs(started_utc,status,duration_min) VALUES (strftime('%Y-%m-%dT%H:%M:%fZ','now'),'running',?)", {std::to_string(m_vpsMinutes)});
            if (r.success) { m_vpsRunId = r.lastInsertRowId; m_vpsRunning = true; SetTimer(m_hwnd, kVpsTimer, 1000, nullptr); VpsTick(); }
        }
        SendUiState();
    } else if (cmd == "vps_stop") {
        if (m_vpsRunning) { m_vpsRunning = false; m_vpsPending = false; KillTimer(m_hwnd,kVpsTimer); m_store->Execute("UPDATE vps_runs SET status='stopped',finished_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?", {std::to_string(m_vpsRunId)}); }
        SendUiState();
    } else if (cmd == "vps_export") {
        auto rows=m_store->Query("SELECT seq,utc,elapsed_ms,disconnected,ok,detail FROM vps_checks WHERE run_id=(SELECT id FROM vps_runs ORDER BY id DESC LIMIT 1) ORDER BY seq", {});
        if (rows.success) {
            std::filesystem::path path=m_dataRoot; path /= L"vps-test-results.json";
            std::ofstream out(path,std::ios::binary); out << rows.jsonResult;
            AddLog(L"VPS results saved: " + path.wstring());
        }
    } else if (cmd == "ui_ready") {
        SendUiState();
    } else if (cmd == "apply_url" || cmd == "apply_url_all") {
        ApplyUrlToAll(getStr("url", L""));
    } else if (cmd == "navigate_panel") {
        int64_t id = getInt("panelId", 0);
        if (id == 0) id = m_focusId;
        if (id == 0 && !m_panels.empty()) id = m_panels.front()->panelId;
        if (SportlyPanel* p = FindPanel(id)) {
            NavigatePanel(p, getStr("url", L""));
            SavePanelSession();
            SendUiState();
        }
    } else if (cmd == "set_side_width" || cmd == "set_agent_width") {
        // Drag handles stream widths while the pointer moves; only the final
        // position is written to the store so a drag is not a burst of writes.
        const bool isSide = cmd == "set_side_width";
        const int requested = static_cast<int>(getInt("width", isSide ? m_sideWidth : m_agentWidth));
        const bool commit = getBool("commit", false);
        const int lo = isSide ? 220 : 260;
        const int hi = isSide ? 720 : 900;
        const int w = std::clamp(requested, lo, hi);
        if (isSide) m_sideWidth = w; else m_agentWidth = w;
        Layout();
        if (commit && m_store) {
            m_store->SetConfig(isSide ? "sportly_mv_side_width" : "sportly_mv_agent_width",
                               std::to_string(w));
        }
    } else if (cmd == "reload_all") {
        ReloadAll();
    } else if (cmd == "open_all") {
        OpenAllAccounts();
    } else if (cmd == "toggle_agent") {
        ToggleAgentPanel();
    } else if (cmd == "close_all") {
        std::vector<int64_t> ids;
        for (auto& p : m_panels) if (p) ids.push_back(p->panelId);
        for (int64_t id : ids) ClosePanel(id);
        SendUiState();
    } else if (cmd == "open_panel") {
        OpenAccount(getInt("accountId", 0));
    } else if (cmd == "focus_panel") {
        int64_t id = getInt("panelId", 0);
        m_focusId = id;
        if (SportlyPanel* p = FindPanel(id)) {
            if (p->controller) p->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        }
        SendUiState();
    } else if (cmd == "close_panel") {
        ClosePanel(getInt("panelId", 0));
    } else if (cmd == "move_panel") {
        MovePanel(getInt("panelId", 0), static_cast<int>(getInt("direction", 0)));
    } else if (cmd == "reorder_panel") {
        ReorderPanel(getInt("panelId", 0), getInt("beforePanelId", 0));
    } else if (cmd == "reload_panel") {
        if (SportlyPanel* p = FindPanel(getInt("panelId", 0))) {
            if (p->webView) {
                if (p->controller) {
                    double zoom = 1.0;
                    if (SUCCEEDED(p->controller->get_ZoomFactor(&zoom)) && zoom > 0.0) p->zoomFactor = zoom;
                }
                p->status = L"loading"; p->ready = false; p->webView->Reload();
            }
            SendUiState();
        }
    } else if (cmd == "fill_all") {
        FillAll();
    } else if (cmd == "fill_panel") {
        if (SportlyPanel* p = FindPanel(getInt("panelId", 0))) {
            FillLogin(p);
            AddLog(L"Opening login for " + p->label);
        }
    } else if (cmd == "fill_login") {
        int64_t accountId = getInt("accountId", 0);
        bool found = false;
        for (auto& p : m_panels) {
            if (p && p->accountId == accountId) { FillLogin(p.get()); found = true; }
        }
        if (!found) {
            SportlyAccount acct;
            if (FindAccount(accountId, acct) && !acct.phone.empty() && !acct.password.empty()) {
                m_pendingManualLoginAccounts.insert(accountId);
                OpenAccount(accountId);
            } else {
                AddLog(L"Save login credentials for this account first.");
            }
        }
    } else if (cmd == "fill_slip") {
        if (SportlyPanel* p = FindPanel(getInt("panelId", 0))) {
            SendToPanel(p, "{\"cmd\":\"fill_betslip\"}");
        }
    } else if (cmd == "place_all") {
        BroadcastBet("place");
        AddLog(L"Place bet sent to all panels.");
    } else if (cmd == "place_bet") {
        if (SportlyPanel* p = FindPanel(getInt("panelId", 0))) {
            std::ostringstream ss;
            ss << "{\"cmd\":\"place_bet\",\"rules\":{\"label\":\"" << JsonEscape(p->label)
               << "\",\"directBet\":" << (m_settings.directBet ? "true" : "false") << "}}";
            m_betSentAt[p->panelId] = GetTickCount64();
            SendToPanel(p, ss.str());
            AddLog(L"Place bet sent to " + p->label);
        }
    } else if (cmd == "cashout") {
        int64_t id = getInt("panelId", 0);
        if (id) {
            if (SportlyPanel* p = FindPanel(id)) SendToPanel(p, "{\"cmd\":\"cashout\"}");
        } else {
            BroadcastBet("cashout");
        }
    } else if (cmd == "reset_slip") {
        if (SportlyPanel* p = FindPanel(getInt("panelId", 0))) SendToPanel(p, "{\"cmd\":\"reset_slip\"}");
    } else if (cmd == "save_account") {
        SportlyAccount acct;
        acct.id = getInt("id", 0);
        acct.label = getStr("label", L"");
        acct.phone = getStr("phone", L"");
        acct.password = getStr("password", L"");
        acct.site = getStr("site", L"sportybet");
        acct.startUrl = getStr("url", L"");
        if (acct.label.empty()) acct.label = acct.phone.empty() ? L"Account" : acct.phone;
        if (acct.site != L"football" && acct.site != L"betano") acct.site = L"sportybet";
        SaveAccount(acct, [this](bool ok, int64_t id) {
            SendToUi(std::string("{\"type\":\"toast\",\"message\":\"") +
                     (ok ? "Account saved" : "Could not save account") + "\"}");
            (void)id;
        });
    } else if (cmd == "delete_account") {
        DeleteAccount(getInt("accountId", 0));
    } else if (cmd == "request_edit") {
        SportlyAccount acct;
        if (FindAccount(getInt("accountId", 0), acct)) {
            std::ostringstream ss;
            ss << "{\"type\":\"edit_account\",\"id\":" << acct.id
               << ",\"label\":\"" << JsonEscape(acct.label)
               << "\",\"phone\":\"" << JsonEscape(acct.phone)
               << "\",\"password\":\"" << JsonEscape(acct.password)
               << "\",\"site\":\"" << JsonEscape(acct.site)
               << "\",\"url\":\"" << JsonEscape(AccountUrl(acct)) << "\"}";
            SendToUi(ss.str());
        }
    } else if (cmd == "set_setting") {
        std::string_view key;
        if (doc["key"].get_string().get(key) != simdjson::SUCCESS) return;
        std::string k(key);
        bool any = false;
        if (k == "syncScroll") { m_settings.syncScroll = getBool("value", true); any = true; }
        else if (k == "directBet") { m_settings.directBet = getBool("value", true); any = true; }
        else if (k == "autoLogin") { m_settings.autoLogin = getBool("value", true); any = true; }
        else if (k == "autoRebet") { m_settings.autoRebet = getBool("value", false); any = true; }
        else if (k == "maxStake") { m_settings.maxStake = getNum("value", 0); any = true; }
        else if (k == "minStake") { m_settings.minStake = getNum("value", 0); any = true; }
        else if (k == "profitCap") { m_settings.profitCap = getNum("value", 0); any = true; }
        else if (k == "rebetEnabled") { m_settings.rebetEnabled = getBool("value", false); any = true; }
        else if (k == "resetIntervalMs") { m_settings.resetIntervalMs = static_cast<int>(getNum("value", 400)); any = true; }
        else if (k == "proxyUrl" || k == "proxy") {
            std::string cleanProxy;
            if (!NormalizeProxy(WideToUtf8(getStr("value", L"")), cleanProxy)) {
                AddLog(L"Proxy URL must be scheme://host:port (for example socks5://1.2.3.4:1080), without user/password.");
                return;
            }
            m_settings.proxyUrl = Utf8ToWide(cleanProxy);
            if (m_store) m_store->SetConfig("sportly_mv_proxy", cleanProxy);
            AddLog(cleanProxy.empty()
                       ? L"Proxy cleared. Restart Feather to apply."
                       : L"Proxy saved. Restart Feather to apply.");
            SendUiState();
            return;
        }
        if (!any) return;

        if (m_store) {
            auto put = [this, &k](const std::string& v) {
                m_store->SetConfig("sportly_mv_" + k, v);
            };
            if (k == "syncScroll") put(m_settings.syncScroll ? "1" : "0");
            else if (k == "directBet") put(m_settings.directBet ? "1" : "0");
            else if (k == "autoLogin") put(m_settings.autoLogin ? "1" : "0");
            else if (k == "autoRebet") put(m_settings.autoRebet ? "1" : "0");
            else if (k == "maxStake") put(std::to_string(m_settings.maxStake));
            else if (k == "minStake") put(std::to_string(m_settings.minStake));
            else if (k == "profitCap") put(std::to_string(m_settings.profitCap));
            else if (k == "rebetEnabled") put(m_settings.rebetEnabled ? "1" : "0");
            else if (k == "resetIntervalMs") put(std::to_string(m_settings.resetIntervalMs));
        }
        for (auto& p : m_panels) ApplyRulesToPanel(p.get());
        SendUiState();
    } else if (cmd == "focus_accounts") {
        SendToUi("{\"type\":\"show_accounts\"}");
    }
}

void SportlyWorkspace::HandlePanelMessage(SportlyPanel* panel, const std::string& json) {
    if (!panel) return;
    try {
        simdjson::ondemand::parser parser;
        simdjson::padded_string padded(json);
        simdjson::ondemand::document doc;
        if (parser.iterate(padded).get(doc) != simdjson::SUCCESS) return;

        std::string_view type;
        if (doc["type"].get_string().get(type) != simdjson::SUCCESS) return;

        if (type == "fixture_signal") {
            // Panels have separate profiles, so chrome.tabs cannot relay between them.
            // Use the actual WebView URL, never a page-provided status URL.
            auto siteHost = [](SportlyPanel* p, const std::wstring& domain) {
                wil::unique_cotaskmem_string source;
                if (!p->webView || FAILED(p->webView->get_Source(&source)) || !source) return false;
                std::wstring url(source.get());
                if (url.rfind(L"https://", 0) != 0) return false;
                auto end = url.find_first_of(L"/:?#", 8);
                auto host = url.substr(8, end == std::wstring::npos ? end : end - 8);
                return host == domain || (host.size() > domain.size() &&
                    host.ends_with(L"." + domain));
            };
            bool betanoPanel = false;
            if (panel->webView) {
                wil::unique_cotaskmem_string source;
                if (SUCCEEDED(panel->webView->get_Source(&source)) && source) {
                    std::wstring url(source.get());
                    if (url.rfind(L"https://", 0) == 0) {
                        auto end = url.find_first_of(L"/:?#", 8);
                        betanoPanel = IsBetanoHost(url.substr(8, end == std::wstring::npos ? end : end - 8));
                    }
                }
            }
            if (!betanoPanel) return;
            simdjson::ondemand::object payload;
            if (doc["payload"].get_object().get(payload) != simdjson::SUCCESS) return;
            std::string_view signal;
            if (payload["type"].get_string().get(signal) != simdjson::SUCCESS) return;
            if (signal != "BETANO_GOAL" && signal != "BETANO_CLOCK" && signal != "BETANO_ODDS_LOCK") return;
            for (auto& target : m_panels) {
                if (target.get() != panel && siteHost(target.get(), L"sportybet.com")) {
                    SendToPanel(target.get(), json);
                }
            }
        } else if (type == "scroll") {
            double y = 0;
            if (doc["y"].get_double().get(y) == simdjson::SUCCESS) {
                if (m_settings.syncScroll) SyncScroll(panel, y);
            }
        } else if (type == "status") {
            std::string_view sv;
            if (doc["url"].get_string().get(sv) == simdjson::SUCCESS) panel->url = Utf8ToWide(std::string(sv));
            if (doc["title"].get_string().get(sv) == simdjson::SUCCESS) panel->title = Utf8ToWide(std::string(sv));
            double bal = 0;
            if (doc["balance"].get_double().get(bal) == simdjson::SUCCESS) panel->balance = bal;
            simdjson::ondemand::array oddsArr;
            if (doc["oddsList"].get_array().get(oddsArr) == simdjson::SUCCESS) {
                panel->odds.clear();
                for (auto v : oddsArr) {
                    double d = 0;
                    if (v.get_double().get(d) == simdjson::SUCCESS) panel->odds.push_back(d);
                    if (panel->odds.size() >= 3) break;
                }
            }
            panel->ready = true;
            panel->status = L"online";
            SendUiState();
        } else if (type == "bridge_ready") {
            panel->ready = true;
            panel->status = L"online";
            ApplyRulesToPanel(panel);
            SendUiState();
        } else if (type == "event") {
            std::string_view ev;
            if (doc["event"].get_string().get(ev) == simdjson::SUCCESS) {
                std::wstring text = panel->label + L": " + Utf8ToWide(std::string(ev));
                AddLog(text);
            }
            SendUiState();
        } else if (type == "result") {
            std::string_view cmd;
            bool ok = false;
            std::string_view reason;
            if (doc["cmd"].get_string().get(cmd) == simdjson::SUCCESS) {
                doc["ok"].get_bool().get(ok);
                doc["reason"].get_string().get(reason);
                bool manual = false;
                doc["manual"].get_bool().get(manual);
                if (cmd == "fill_credentials" && manual) panel->manualLoginPending = false;
                std::wstring text = panel->label + L": " + Utf8ToWide(std::string(cmd)) +
                                    (ok ? L" -> ok" : L" -> failed");
                if (!reason.empty()) text += L" (" + Utf8ToWide(std::string(reason)) + L")";

                if (cmd == "place_bet") {
                    int64_t elapsed = 0;
                    bool staged = false;
                    doc["elapsedMs"].get_int64().get(elapsed);
                    doc["staged"].get_bool().get(staged);
                    auto it = m_betSentAt.find(panel->panelId);
                    int64_t rtt = 0;
                    if (it != m_betSentAt.end()) {
                        rtt = static_cast<int64_t>(GetTickCount64() - it->second);
                        m_betSentAt.erase(it);
                    }
                    if (elapsed > 0) {
                        panel->lastBetMs = static_cast<int>(elapsed);
                        panel->lastRoundTripMs = static_cast<int>(rtt);
                        panel->hasBetTiming = true;
                        text += L" | send->placed " + std::to_wstring(elapsed) +
                                L" ms (round-trip " + std::to_wstring(rtt) + L" ms)";
                        SendToPanel(panel,
                            "{\"cmd\":\"log_timing\",\"ms\":" + std::to_string(elapsed) +
                            ",\"rtt\":" + std::to_string(rtt) +
                            ",\"ok\":" + (ok ? "true" : "false") +
                            ",\"staged\":" + (staged ? "true" : "false") +
                            ",\"reason\":\"" + JsonEscape(std::string(reason)) +
                            "\",\"label\":\"" + JsonEscape(panel->label) + "\"}");
                    }
                }
                AddLog(text);
                SendUiState();
            }
        }
    } catch (...) {}
}

void SportlyWorkspace::SyncScroll(SportlyPanel* source, double y) {
    static ULONGLONG last = 0;
    ULONGLONG now = GetTickCount64();
    if (now - last < 45) return;
    last = now;

    int iy = static_cast<int>(y);
    std::string msg = "{\"cmd\":\"scroll_to\",\"y\":" + std::to_string(iy) + "}";
    for (auto& p : m_panels) {
        if (p.get() == source) continue;
        SendToPanel(p.get(), msg);
    }
}

void SportlyWorkspace::SendToPanel(SportlyPanel* panel, const std::string& json) {
    if (!panel || !panel->webView || json.empty()) return;
    std::wstring w = Utf8ToWide(json);
    panel->webView->PostWebMessageAsJson(w.c_str());
}

void SportlyWorkspace::SendToUi(const std::string& json) {
    if (json.empty()) return;
    std::wstring w = Utf8ToWide(json);
    if (m_topWebView) m_topWebView->PostWebMessageAsJson(w.c_str());
    if (m_sideWebView) m_sideWebView->PostWebMessageAsJson(w.c_str());
}

void SportlyWorkspace::SendUiState() {
    if (m_focusId) m_agentHost.SetFocus(m_focusId);
    if (m_topWebView || m_sideWebView) SendToUi(BuildStateJson());
    // Keep the agent's panel list current without it having to poll.
    if (m_agentWebView) {
        std::string payload = "{\"type\":\"agent:panels\",\"panels\":" + m_agentHost.PanelsJson() + "}";
        m_agentWebView->PostWebMessageAsJson(Utf8ToWide(payload).c_str());
    }
}

void SportlyWorkspace::VpsResult(bool ok, const std::string& detail) {
    if (!m_vpsRunning) return;
    m_store->Execute("INSERT INTO vps_checks(run_id,seq,utc,elapsed_ms,disconnected,ok,detail) VALUES (?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'),?,?,?,?)",
        {std::to_string(m_vpsRunId),std::to_string(++m_vpsSequence),std::to_string(GetTickCount64()-m_vpsStarted),m_vpsDisconnected ? "1" : "0",ok ? "1" : "0",detail});
    SendUiState();
}

void SportlyWorkspace::VpsTick() {
    if (!m_vpsRunning) return;
    const ULONGLONG now = GetTickCount64();
    if (m_vpsMinutes > 0 && now-m_vpsStarted >= static_cast<ULONGLONG>(m_vpsMinutes)*60000) {
        m_vpsRunning=false; m_vpsPending=false; KillTimer(m_hwnd,kVpsTimer);
        m_store->Execute("UPDATE vps_runs SET status='finished',finished_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?",{std::to_string(m_vpsRunId)});
        SendUiState(); return;
    }
    if (m_vpsPending) {
        if (now-m_vpsPendingAt >= 5000) { m_vpsPending=false; VpsResult(false,"browser check timed out"); }
        return;
    }
    if (m_vpsSequence && now-m_vpsPendingAt < 10000) return;
    m_vpsPending=true; m_vpsPendingAt=now;
    if (!m_topWebView) { m_vpsPending=false; VpsResult(false,"browser unavailable"); return; }
    // The control deck contains an inert fixture. CDP sends trusted input to it.
    const std::wstring setup=L"(function(){var x=document.getElementById('vpsFixture');if(!x){x=document.createElement('input');x.id='vpsFixture';x.style.cssText='position:absolute;left:2px;top:2px;width:8px;height:8px;opacity:.01';document.body.appendChild(x)}x.value='';x.focus();return true})()";
    m_topWebView->ExecuteScript(setup.c_str(),
        Callback<ICoreWebView2ExecuteScriptCompletedHandler>([this](HRESULT hr,LPCWSTR) -> HRESULT {
            if (!m_vpsRunning || !m_vpsPending) return S_OK;
            if (FAILED(hr)) { m_vpsPending=false; VpsResult(false,"fixture setup failed"); return S_OK; }
            const wchar_t* method=L"Input.dispatchKeyEvent";
            const wchar_t* params=L"{\"type\":\"char\",\"text\":\"v\"}";
            m_topWebView->CallDevToolsProtocolMethod(method,params,
                Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>([this](HRESULT inputHr,LPCWSTR) -> HRESULT {
                    if (!m_vpsRunning || !m_vpsPending) return S_OK;
                    if (FAILED(inputHr)) { m_vpsPending=false; VpsResult(false,"browser input failed"); return S_OK; }
                    m_topWebView->ExecuteScript(L"document.getElementById('vpsFixture')?.value==='v'",
                        Callback<ICoreWebView2ExecuteScriptCompletedHandler>([this](HRESULT verifyHr,LPCWSTR value) -> HRESULT {
                            if (!m_vpsRunning || !m_vpsPending) return S_OK;
                            m_vpsPending=false;
                            VpsResult(SUCCEEDED(verifyHr) && value && wcscmp(value,L"true")==0,
                                      SUCCEEDED(verifyHr) && value && wcscmp(value,L"true")==0 ? "browser input verified" : "browser input mismatch");
                            return S_OK;
                        }).Get());
                    return S_OK;
                }).Get());
            return S_OK;
        }).Get());
}

std::string SportlyWorkspace::BuildVpsJson() {
    auto run=m_store->Query("SELECT id,started_utc,finished_utc,status,duration_min FROM vps_runs ORDER BY id DESC LIMIT 1",{});
    auto checks=m_store->Query("SELECT seq,utc,elapsed_ms,disconnected,ok,detail FROM vps_checks WHERE run_id=(SELECT id FROM vps_runs ORDER BY id DESC LIMIT 1) ORDER BY seq DESC LIMIT 30",{});
    auto stats=m_store->Query("SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN ok=0 THEN 1 ELSE 0 END),0) AS failures, COALESCE(SUM(CASE WHEN disconnected=1 THEN 1 ELSE 0 END),0) AS disconnected_checks, COALESCE(MAX(gap),0) AS max_gap_ms, COALESCE(MAX(CASE WHEN disconnected=1 THEN elapsed_ms END)-MIN(CASE WHEN disconnected=1 THEN elapsed_ms END),0) AS disconnected_span_ms FROM (SELECT ok,disconnected,elapsed_ms-LAG(elapsed_ms) OVER (ORDER BY seq) AS gap FROM vps_checks WHERE run_id=(SELECT id FROM vps_runs ORDER BY id DESC LIMIT 1))",{});
    return "{\"running\":"+std::string(m_vpsRunning?"true":"false")+
      ",\"stats\":"+(stats.success?stats.jsonResult:"[]")+
      ",\"run\":"+(run.success?run.jsonResult:"[]")+
      ",\"checks\":"+(checks.success?checks.jsonResult:"[]")+"}";
}

std::string SportlyWorkspace::BuildStateJson() {
    std::ostringstream ss;
    ss << "{\"type\":\"state\",\"focusId\":" << m_focusId
       << ",\"agentVisible\":" << (m_agentVisible ? "true" : "false")
       << ",\"accounts\":" << BuildAccountsJson()
       << ",\"panels\":" << BuildPanelsJson()
       << ",\"settings\":" << BuildSettingsJson()
       << ",\"vps\":" << BuildVpsJson()
       << ",\"log\":[";
    bool first = true;
    for (const auto& line : m_log) {
        if (!first) ss << ",";
        first = false;
        ss << "\"" << JsonEscape(line) << "\"";
    }
    ss << "]}";
    return ss.str();
}

std::string SportlyWorkspace::BuildAccountsJson() {
    std::ostringstream ss;
    ss << "[";
    bool first = true;
    for (const auto& a : m_accounts) {
        if (!first) ss << ",";
        first = false;
        ss << "{\"id\":" << a.id
           << ",\"label\":\"" << JsonEscape(a.label)
           << "\",\"phone\":\"" << JsonEscape(a.phone)
           << "\",\"site\":\"" << JsonEscape(a.site)
           << "\",\"url\":\"" << JsonEscape(AccountUrl(a))
           << "\",\"enabled\":" << (a.enabled ? "true" : "false") << "}";
    }
    ss << "]";
    return ss.str();
}

std::string SportlyWorkspace::BuildPanelsJson() {
    std::ostringstream ss;
    ss << "[";
    bool first = true;
    std::unordered_map<int64_t, int> accountTabNumbers;
    for (const auto& p : m_panels) {
        if (!p) continue;
        const int tabNumber = ++accountTabNumbers[p->accountId];
        if (!first) ss << ",";
        first = false;
        ss << "{\"panelId\":" << p->panelId
           << ",\"accountId\":" << p->accountId
           << ",\"tabNumber\":" << tabNumber
           << ",\"index\":" << p->index
           << ",\"label\":\"" << JsonEscape(p->label)
           << "\",\"site\":\"" << JsonEscape(p->site)
           << "\",\"url\":\"" << JsonEscape(p->url)
           << "\",\"title\":\"" << JsonEscape(p->title)
           << "\",\"status\":\"" << JsonEscape(p->status)
           << "\",\"balance\":" << p->balance
           << ",\"odds\":[";
        for (size_t k = 0; k < p->odds.size(); ++k) {
            if (k) ss << ",";
            ss << p->odds[k];
        }
        ss << "],\"betMs\":" << p->lastBetMs
           << ",\"rttMs\":" << p->lastRoundTripMs
           << ",\"hasBetTiming\":" << (p->hasBetTiming ? "true" : "false")
           << ",\"ready\":" << (p->ready ? "true" : "false") << "}";
    }
    ss << "]";
    return ss.str();
}

std::string SportlyWorkspace::BuildSettingsJson() {
    std::ostringstream ss;
    ss << std::fixed << std::setprecision(2);
    ss << "{\"syncScroll\":" << (m_settings.syncScroll ? "true" : "false")
       << ",\"proxyUrl\":\"" << JsonEscape(WideToUtf8(m_settings.proxyUrl)) << "\""
       << ",\"directBet\":" << (m_settings.directBet ? "true" : "false")
       << ",\"autoLogin\":" << (m_settings.autoLogin ? "true" : "false")
       << ",\"loadEngineExtension\":" << (m_settings.loadEngineExtension ? "true" : "false")
       << ",\"maxStake\":" << m_settings.maxStake
       << ",\"minStake\":" << m_settings.minStake
       << ",\"profitCap\":" << m_settings.profitCap
       << ",\"rebetEnabled\":" << (m_settings.rebetEnabled ? "true" : "false")
       << ",\"resetIntervalMs\":" << m_settings.resetIntervalMs
       << ",\"autoRebet\":" << (m_settings.autoRebet ? "true" : "false")
       << "}";
    return ss.str();
}

void SportlyWorkspace::AddLog(const std::wstring& line) {
    SYSTEMTIME st{};
    GetLocalTime(&st);
    wchar_t stamp[16]{};
    swprintf_s(stamp, L"%02d:%02d:%02d ", st.wHour, st.wMinute, st.wSecond);
    m_log.push_back(std::wstring(stamp) + line);
    if (m_log.size() > 200) m_log.erase(m_log.begin(), m_log.begin() + 100);
    SendUiState();
}

} // namespace Feather
