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
#include <tuple>
#include <fstream>
#include <iomanip>
#include <algorithm>
#include <filesystem>
#include <cstdio>
#include <cmath>
#include <cwchar>
#include <cwctype>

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
    std::wstring lower = host;
    std::transform(lower.begin(), lower.end(), lower.begin(), [](wchar_t ch) {
        return static_cast<wchar_t>(std::towlower(static_cast<wint_t>(ch)));
    });
    for (const wchar_t* domain : kDomains) {
        const std::wstring d(domain);
        if (lower == d || (lower.size() > d.size() && lower.ends_with(L"." + d))) return true;
    }
    return false;
}

std::string PercentEncodeUtf8(const std::string& input) {
    static const char* kHex = "0123456789ABCDEF";
    std::string out;
    out.reserve(input.size() * 2);
    for (unsigned char c : input) {
        if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
            c == '-' || c == '_' || c == '.' || c == '~') {
            out.push_back(static_cast<char>(c));
        } else {
            out.push_back('%');
            out.push_back(kHex[(c >> 4) & 0xF]);
            out.push_back(kHex[c & 0xF]);
        }
    }
    return out;
}

std::wstring TrimFixtureField(const std::wstring& s) {
    std::wstring out = s;
    while (!out.empty() && iswspace(out.back())) out.pop_back();
    while (!out.empty() && iswspace(out.front())) out.erase(out.begin());
    if (out.size() > 120) out.resize(120);
    return out;
}

bool IsBetanoLiveEventUrl(const std::wstring& url) {
    // Matches /live/<slug>/<5+ digits> or /live/<5+ digits>
    size_t pos = url.find(L"/live/");
    if (pos == std::wstring::npos) return false;
    size_t i = pos + 6;
    while (i < url.size() && url[i] != L'?' && url[i] != L'#') {
        size_t segStart = i;
        while (i < url.size() && url[i] != L'/' && url[i] != L'?' && url[i] != L'#') ++i;
        size_t segLen = i - segStart;
        if (segLen >= 5) {
            bool allDigits = true;
            for (size_t k = segStart; k < i; ++k) {
                if (url[k] < L'0' || url[k] > L'9') { allDigits = false; break; }
            }
            if (allDigits) return true;
        }
        if (i < url.size() && url[i] == L'/') ++i;
    }
    return false;
}

std::wstring BuildBetanoLiveUrl(const std::wstring& baseUrl,
                                const std::wstring& home,
                                const std::wstring& away,
                                const std::wstring& match) {
    std::wstring origin = L"https://www.betano.ng";
    std::wstring norm = NormalizeUrl(baseUrl);
    if (norm.rfind(L"https://", 0) == 0) {
        size_t end = norm.find_first_of(L"/:?#", 8);
        std::wstring host = norm.substr(8, end == std::wstring::npos ? end : end - 8);
        if (IsBetanoHost(host)) {
            origin = L"https://" + host;
        }
    }
    std::ostringstream payload;
    payload << "{\"home\":\"" << JsonEscape(home)
            << "\",\"away\":\"" << JsonEscape(away)
            << "\",\"match\":\"" << JsonEscape(match)
            << "\",\"ts\":" << static_cast<unsigned long long>(GetTickCount64()) << "}";
    return origin + L"/live/#sportly_find=" + Utf8ToWide(PercentEncodeUtf8(payload.str()));
}

void SplitFixtureText(const std::wstring& raw, std::wstring& homeOut, std::wstring& awayOut, std::wstring& matchOut) {
    std::wstring text = TrimFixtureField(raw);
    if (text.empty()) return;
    static const wchar_t* kSeps[] = { L" vs. ", L" vs ", L" v. ", L" v ", L" \u2013 ", L" \u2014 " };
    std::wstring lower = text;
    std::transform(lower.begin(), lower.end(), lower.begin(), [](wchar_t ch) {
        return static_cast<wchar_t>(std::towlower(static_cast<wint_t>(ch)));
    });
    for (const wchar_t* sep : kSeps) {
        size_t pos = lower.find(sep);
        if (pos != std::wstring::npos && pos > 0) {
            homeOut = TrimFixtureField(text.substr(0, pos));
            awayOut = TrimFixtureField(text.substr(pos + std::wcslen(sep)));
            if (!homeOut.empty() && !awayOut.empty()) {
                matchOut = homeOut + L" vs " + awayOut;
                return;
            }
        }
    }
    if (matchOut.empty()) matchOut = text;
}

double FiniteOrZero(double v) {
    return std::isfinite(v) ? v : 0.0;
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

}

SportlyWorkspace::~SportlyWorkspace() {
    if (m_alive) *m_alive = false;
    if (m_hwnd) {
        WTSUnRegisterSessionNotification(m_hwnd);
        KillTimer(m_hwnd, kVpsTimer);
        KillTimer(m_hwnd, kLoginTimer);
    }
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
    m_settings.directBet = flag("direct_bet", true);
    m_settings.autoLogin = flag("auto_login", true);
    m_settings.loadEngineExtension = flag("engine_ext", true);
    m_settings.maxStake = num("max_stake", 0.0);
    m_settings.minStake = num("min_stake", 0.0);
    m_settings.profitCap = num("profit_cap", 7000.0);
    m_settings.rebetEnabled = flag("rebet", false);
    m_settings.resetIntervalMs = static_cast<int>(num("reset_ms", 400.0));
    m_settings.autoZoomOnExpand = flag("auto_zoom_expand", true);
    m_settings.gridCols = std::clamp(static_cast<int>(num("grid_cols", 0.0)), 0, 4);
    m_settings.defaultZoom = std::clamp(num("default_zoom", 1.0), 0.25, 3.0);
    m_sideCollapsed = flag("side_collapsed", false);
    m_sideWidth = std::clamp(static_cast<int>(num("side_width", static_cast<double>(kSidebarWidth))), 220, 720);
    m_settings.autoRebet = flag("auto_reset", false);
    if (m_store) {
        auto loadAux = [this](const char* key, const char* tsKey, std::string& payloadOut, double& tsOut) {
            std::string saved = m_store->GetConfig(key, "");
            if (saved.empty() || saved.size() > 65536) return;
            payloadOut = std::move(saved);
            std::string tsStr = m_store->GetConfig(tsKey, "");
            if (!tsStr.empty()) {
                try {
                    const double v = std::stod(tsStr);
                    if (std::isfinite(v) && v >= 0.0) tsOut = v;
                } catch (...) {}
            }
        };
        loadAux("sportly_aux_sportybet", "sportly_aux_sportybet_ts", m_sportyAuxPayload, m_sportyAuxUpdatedAt);
        loadAux("sportly_aux_football", "sportly_aux_football_ts", m_footballAuxPayload, m_footballAuxUpdatedAt);
    }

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

    if (m_store) {
        m_store->Execute("CREATE TABLE IF NOT EXISTS vps_runs (id INTEGER PRIMARY KEY, started_utc TEXT, finished_utc TEXT, status TEXT, duration_min INTEGER);", {});
        m_store->Execute("CREATE TABLE IF NOT EXISTS vps_checks (run_id INTEGER, seq INTEGER, utc TEXT, elapsed_ms INTEGER, disconnected INTEGER, ok INTEGER, detail TEXT);", {});
        m_store->Execute("UPDATE vps_runs SET status='incomplete' WHERE status='running';", {});
    }
    m_vpsDirty = true;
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
        case WM_PAINT: {
            PAINTSTRUCT ps{};
            HDC dc = BeginPaint(m_hwnd, &ps);
            RECT rc{};
            GetClientRect(m_hwnd, &rc);
            HBRUSH bg = CreateSolidBrush(RGB(10, 14, 19));
            FillRect(dc, &rc, bg);
            DeleteObject(bg);
            if (!RectEmpty(m_focusBorderRect) && (m_panels.size() > 1 || m_expandedPanelId != 0)) {
                const COLORREF borderColor = (m_expandedPanelId != 0) ? RGB(56, 189, 248) : RGB(16, 185, 129);
                HBRUSH frame = CreateSolidBrush(borderColor);
                FrameRect(dc, &m_focusBorderRect, frame);
                RECT inner = m_focusBorderRect;
                InflateRect(&inner, -1, -1);
                if (!RectEmpty(inner)) FrameRect(dc, &inner, frame);
                DeleteObject(frame);
            }
            EndPaint(m_hwnd, &ps);
            return 0;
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
                        m_vpsRunning=false; m_vpsPending=false;
                        if (m_hwnd) KillTimer(m_hwnd,kVpsTimer);
                        if (m_store) {
                            m_store->Execute("UPDATE vps_runs SET status='finished',finished_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?",{std::to_string(m_vpsRunId)});
                            m_vpsDirty = true;
                        }
                        SendUiState();
                    }
                }
            }
            return 0;
        case WM_TIMER:
            if (wParam == kVpsTimer) { VpsTick(); return 0; }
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
    options->put_AdditionalBrowserArguments(kBrowserFlags);

    auto alive = m_alive;
    HRESULT hr = CreateCoreWebView2EnvironmentWithOptions(
        nullptr, panelsPath.c_str(), options.Get(),
        Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
            [this, alive](HRESULT result, ICoreWebView2Environment* env) -> HRESULT {
                if (!*alive) return S_OK;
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

    auto alive = m_alive;
    env10->CreateCoreWebView2ControllerWithOptions(
        m_hwnd, options.get(),
        Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
            [this, alive, topBar](HRESULT result, ICoreWebView2Controller* controller) -> HRESULT {
                if (!*alive) {
                    if (controller) controller->Close();
                    return S_OK;
                }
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
    HookUiAccelerators(controller, true);
    // The deck is rendered from a string; resend state once the document is
    // ready so a view that finished loading after a panel change is not stale.
    auto alive = m_alive;
    webView->add_NavigationCompleted(
        Callback<ICoreWebView2NavigationCompletedEventHandler>(
            [this, alive](ICoreWebView2* /*sender*/, ICoreWebView2NavigationCompletedEventArgs* /*args*/) -> HRESULT {
                if (!*alive) return S_OK;
                SendUiState();
                return S_OK;
            }
        ).Get(), nullptr);
    LoadUiHtml(webView, topBar);
    Layout();
}

void SportlyWorkspace::HookUiMessages(ICoreWebView2* webView, bool topBar) {
    if (!webView) return;
    auto alive = m_alive;
    webView->add_WebMessageReceived(
        Callback<ICoreWebView2WebMessageReceivedEventHandler>(
            [this, alive, topBar](ICoreWebView2* /*sender*/, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                if (!*alive) return S_OK;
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

void SportlyWorkspace::NotifyWindowMoved() {
    if (m_topController) m_topController->NotifyParentWindowPositionChanged();
    if (m_sideController) m_sideController->NotifyParentWindowPositionChanged();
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
    int sideW = m_sideCollapsed ? 0 : std::min(scaled(m_sideWidth), std::max(scaled(200), w / 3));
    {
        static int lastW = -1, lastH = -1;
        if (w != lastW || h != lastH) {
            lastW = w; lastH = h;
            Log("Layout: client=" + std::to_string(w) + "x" + std::to_string(h));
        }
    }

    if (m_topController) {
        RECT r{0, 0, w, topH};
        m_topController->put_Bounds(r);
        m_topController->put_IsVisible(TRUE);
    }
    if (m_sideController) {
        if (m_sideCollapsed || sideW <= 0) {
            m_sideController->put_IsVisible(FALSE);
        } else {
            RECT r{0, topH, sideW, h};
            m_sideController->put_Bounds(r);
            m_sideController->put_IsVisible(TRUE);
        }
    }
    RECT content{sideW, topH, w, h};
    m_focusBorderRect = RECT{};
    if (RectEmpty(content)) {
        InvalidateRect(m_hwnd, nullptr, TRUE);
        return;
    }

    size_t n = m_panels.size();
    if (n == 0) {
        m_expandedPanelId = 0;
        InvalidateRect(m_hwnd, nullptr, TRUE);
        return;
    }

    const int gap = scaled(kCellGap);
    if (m_expandedPanelId != 0) {
        SportlyPanel* expanded = FindPanel(m_expandedPanelId);
        if (!expanded) {
            m_expandedPanelId = 0;
        } else {
            for (auto& panel : m_panels) {
                if (!panel || !panel->controller) continue;
                if (panel.get() == expanded) {
                    RECT cell{content.left + gap, content.top + gap, content.right - gap, content.bottom - gap};
                    if (!RectEmpty(cell)) {
                        panel->controller->put_Bounds(cell);
                    }
                    panel->controller->put_IsVisible(TRUE);
                    panel->controller->NotifyParentWindowPositionChanged();
                    m_focusBorderRect = content;
                } else {
                    panel->controller->put_IsVisible(FALSE);
                }
            }
            InvalidateRect(m_hwnd, nullptr, TRUE);
            return;
        }
    }

    int cols = 1;
    int rows = 1;
    if (m_settings.gridCols > 0) {
        cols = std::clamp(m_settings.gridCols, 1, static_cast<int>(n));
        rows = static_cast<int>((n + cols - 1) / cols);
    } else if (n == 1) { cols = 1; rows = 1; }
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
    int minCell = scaled(220);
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
        RECT outer{x1, y1, x2, y2};
        RECT cell{x1 + gap, y1 + gap, x2 - gap, y2 - gap};
        if (!RectEmpty(cell)) panel->controller->put_Bounds(cell);
        panel->controller->put_IsVisible(TRUE);
        panel->controller->NotifyParentWindowPositionChanged();
        if (panel->panelId == m_focusId) {
            m_focusBorderRect = outer;
        }
    }
    InvalidateRect(m_hwnd, nullptr, TRUE);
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

    if (!account.password.empty() && protectedPass.empty()) {
        Log("SportlyWorkspace: DPAPI password protection failed; account not saved");
        if (onDone) onDone(false, id);
        return;
    }

    if (account.id > 0) {
        if (account.password.empty()) {
            SportlyAccount existing;
            if (FindAccount(account.id, existing) && !existing.password.empty()) {
                protectedPass = ProtectSecret(existing.password);
                if (protectedPass.empty()) {
                    Log("SportlyWorkspace: DPAPI password protection failed; existing account retained");
                    if (onDone) onDone(false, id);
                    return;
                }
            }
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
    // Ad-hoc views, UI profiles and all saved accounts remain untouched.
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
    auto alive = m_alive;
    auto fail = [this, alive, id]() {
        if (!*alive) return;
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
            [this, alive, id, profiles, fail](HRESULT status, ICoreWebView2Controller* raw) -> HRESULT {
                if (!*alive) {
                    if (raw) raw->Close();
                    return S_OK;
                }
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
                        [this, alive, id, profiles, controller, profile8, fail](HRESULT cleared) -> HRESULT {
                            if (!*alive) { controller->Close(); return S_OK; }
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

void SportlyWorkspace::CreatePanel(const SportlyAccount& account, const std::wstring& url, double initialZoom, std::function<void(bool)> onDone, const PendingBetanoFind* betanoFind) {
    if (account.id > 0 && std::find(m_deletingAccounts.begin(), m_deletingAccounts.end(), account.id) != m_deletingAccounts.end()) return;
    if (!m_envReady) {
        if (account.id > 0) m_pendingOpenAccounts.push_back(account.id);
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
    std::wstring profileName;
    if (account.id > 0) {
        // SQLite may reuse a deleted row ID. Include login identity so a new
        // account can never inherit that row's cookies or authenticated session.
        uint64_t identity = 14695981039346656037ULL;
        const std::string profileIdentity = WideToUtf8(account.site) + "\n" + WideToUtf8(account.phone);
        for (unsigned char c : profileIdentity) {
            identity ^= c;
            identity *= 1099511628211ULL;
        }
        profileName = L"acct_" + std::to_wstring(account.id) + L"_" + std::to_wstring(identity);
    } else {
        // Stable non-acct_ profile for auto-launched Betano helper panels so
        // CleanupDeletedAccountProfiles() leaves it untouched.
        profileName = (account.site == L"betano") ? L"betano_auto" : L"feather_adhoc";
    }
    options->put_ProfileName(profileName.c_str());
    options->put_IsInPrivateModeEnabled(FALSE);

    const int64_t accountId = account.id;
    const int64_t panelId = m_nextPanelId++;
    const std::wstring targetUrl = url.empty() ? AccountUrl(account) : url;
    const std::wstring site = account.site;
    const std::wstring label = account.label;
    PendingBetanoFind findCopy = betanoFind ? *betanoFind : PendingBetanoFind{};

    const double startZoom = (initialZoom >= 0.25 && initialZoom <= 3.0) ? initialZoom : m_settings.defaultZoom;
    auto alive = m_alive;
    env10->CreateCoreWebView2ControllerWithOptions(
        m_hwnd, options.get(),
        Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
            [this, alive, panelId, accountId, targetUrl, site, label, startZoom, onDone, findCopy](HRESULT result, ICoreWebView2Controller* controller) -> HRESULT {
                if (!*alive) {
                    if (controller) controller->Close();
                    return S_OK;
                }
                if (FAILED(result) || !controller) {
                    AddLog(L"Could not open panel (WebView2 error).");
                    if (onDone) onDone(false);
                    return result;
                }

                if (accountId > 0 && std::find(m_deletingAccounts.begin(), m_deletingAccounts.end(), accountId) != m_deletingAccounts.end()) {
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
                panel->manualLoginPending = (accountId > 0) && (m_pendingManualLoginAccounts.erase(accountId) > 0);
                panel->controller = controller;
                panel->webView = webView;
                panel->zoomFactor = std::clamp(startZoom, 0.25, 3.0);
                panel->pendingBetanoFind = findCopy;
                panel->index = static_cast<int>(m_panels.size());
                SportlyPanel* raw = panel.get();
                m_panels.push_back(std::move(panel));
                if (m_expandedPanelId != 0 && m_restoringPanels == 0) {
                    RestoreGrid();
                }
                m_focusId = panelId;
                SavePanelSession();

                HookPanel(raw);
                HookUiAccelerators(controller, false);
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
    auto alive = m_alive;
    panel->webView->add_WebMessageReceived(
        Callback<ICoreWebView2WebMessageReceivedEventHandler>(
            [this, alive, panelId](ICoreWebView2* /*sender*/, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                if (!*alive) return S_OK;
                SportlyPanel* p = FindPanel(panelId);
                if (!p) return S_OK;
                wil::unique_cotaskmem_string raw;
                if (SUCCEEDED(args->get_WebMessageAsJson(&raw)) && raw) {
                    HandlePanelMessage(p, WideToUtf8(raw.get()));
                }
                return S_OK;
            }
        ).Get(), &panel->tokenMessage);

    panel->webView->add_NavigationStarting(
        Callback<ICoreWebView2NavigationStartingEventHandler>(
            [this, alive, panelId](ICoreWebView2* /*sender*/, ICoreWebView2NavigationStartingEventArgs* /*args*/) -> HRESULT {
                if (!*alive) return S_OK;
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
            [this, alive, panelId](ICoreWebView2* /*sender*/, ICoreWebView2NavigationCompletedEventArgs* args) -> HRESULT {
                if (!*alive) return S_OK;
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
            [this, alive, panelId](ICoreWebView2* sender, ICoreWebView2SourceChangedEventArgs* /*args*/) -> HRESULT {
                if (!*alive) return S_OK;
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
            [this, alive, panelId](ICoreWebView2* sender, IUnknown* /*args*/) -> HRESULT {
                if (!*alive) return S_OK;
                if (SportlyPanel* p = FindPanel(panelId)) {
                    wil::unique_cotaskmem_string title;
                    if (SUCCEEDED(sender->get_DocumentTitle(&title)) && title) p->title = title.get();
                    SendUiState();
                }
                return S_OK;
            }
        ).Get(), &panel->tokenTitleChanged);

    panel->webView->add_HistoryChanged(
        Callback<ICoreWebView2HistoryChangedEventHandler>(
            [this, alive, panelId](ICoreWebView2* sender, IUnknown* /*args*/) -> HRESULT {
                if (!*alive) return S_OK;
                if (SportlyPanel* p = FindPanel(panelId)) {
                    BOOL back = FALSE, fwd = FALSE;
                    sender->get_CanGoBack(&back);
                    sender->get_CanGoForward(&fwd);
                    p->canGoBack = back != FALSE;
                    p->canGoForward = fwd != FALSE;
                    SendUiState();
                }
                return S_OK;
            }
        ).Get(), &panel->tokenHistoryChanged);

    if (panel->controller) {
        if (std::abs(panel->zoomFactor - 1.0) > 1e-6) {
            panel->controller->put_ZoomFactor(panel->zoomFactor);
        } else {
            double initialZoom = 1.0;
            if (SUCCEEDED(panel->controller->get_ZoomFactor(&initialZoom)) && initialZoom > 0.0) {
                panel->zoomFactor = initialZoom;
            }
        }
        panel->controller->add_ZoomFactorChanged(
            Callback<ICoreWebView2ZoomFactorChangedEventHandler>(
                [this, alive, panelId](ICoreWebView2Controller* sender, IUnknown* /*args*/) -> HRESULT {
                    if (!*alive) return S_OK;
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
                [this, alive, panelId](ICoreWebView2Controller* /*sender*/, IUnknown* /*args*/) -> HRESULT {
                    if (!*alive) return S_OK;
                    if (SportlyPanel* p = FindPanel(panelId)) {
                        if (m_focusId != p->panelId) {
                            m_focusId = p->panelId;
                            Layout();
                        }
                        SendUiState();
                    }
                    return S_OK;
                }
            ).Get(), &panel->tokenGotFocus);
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
    PushPendingBetanoFind(panel);
    PushPanelModeToPanel(panel);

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
        if (acct.site == L"betano") return;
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
       << ",\"maxStake\":" << FiniteOrZero(m_settings.maxStake)
       << ",\"minStake\":" << FiniteOrZero(m_settings.minStake)
       << ",\"profitCap\":" << FiniteOrZero(m_settings.profitCap)
       << ",\"rebetEnabled\":" << (m_settings.rebetEnabled ? "true" : "false")
       << ",\"autoReset\":false"
       << ",\"resetIntervalMs\":" << std::clamp(m_settings.resetIntervalMs, 40, 60000)
       << "}}";
    SendToPanel(panel, ss.str());
}

void SportlyWorkspace::OpenBetanoForFixture(const std::wstring& rawHome,
                                            const std::wstring& rawAway,
                                            const std::wstring& rawMatch) {
    std::wstring home = TrimFixtureField(rawHome);
    std::wstring away = TrimFixtureField(rawAway);
    std::wstring match = TrimFixtureField(rawMatch);
    if ((home.empty() || away.empty()) && !match.empty()) {
        SplitFixtureText(match, home, away, match);
    }
    if (match.empty() && !home.empty() && !away.empty()) {
        match = home + L" vs " + away;
    }
    if (home.empty() || away.empty()) {
        AddLog(L"Open a live match on SportyBet or Football.com first.");
        SendToUi("{\"type\":\"toast\",\"tone\":\"warn\",\"message\":\"Open a live match page first to detect the teams.\"}");
        return;
    }

    SportlyAccount targetAccount;
    bool foundSaved = false;
    for (const auto& acct : m_accounts) {
        if (acct.enabled && acct.site == L"betano") {
            targetAccount = acct;
            foundSaved = true;
            break;
        }
    }
    if (!foundSaved) {
        targetAccount.id = 0;
        targetAccount.label = L"Betano";
        targetAccount.site = L"betano";
        targetAccount.startUrl = L"https://www.betano.ng/";
        targetAccount.enabled = true;
    }

    const std::wstring baseUrl = AccountUrl(targetAccount);
    const std::wstring liveUrl = BuildBetanoLiveUrl(baseUrl, home, away, match);
    PendingBetanoFind pending;
    pending.active = true;
    pending.home = home;
    pending.away = away;
    pending.match = match;
    pending.expiresAt = GetTickCount64() + 30000ULL;

    AddLog(L"Opening Betano for: " + match);
    SendToUi("{\"type\":\"toast\",\"message\":\"Opening Betano for " + JsonEscape(match) + "\"}");
    CreatePanel(targetAccount, liveUrl, 0.0, nullptr, &pending);
}

void SportlyWorkspace::PushPendingBetanoFind(SportlyPanel* panel) {
    if (!panel || !panel->pendingBetanoFind.active) return;
    const ULONGLONG now = GetTickCount64();
    if (now > panel->pendingBetanoFind.expiresAt || IsBetanoLiveEventUrl(panel->url)) {
        panel->pendingBetanoFind.active = false;
        return;
    }
    std::ostringstream ss;
    ss << "{\"type\":\"find_betano_match\",\"payload\":{"
       << "\"home\":\"" << JsonEscape(panel->pendingBetanoFind.home) << "\","
       << "\"away\":\"" << JsonEscape(panel->pendingBetanoFind.away) << "\","
       << "\"match\":\"" << JsonEscape(panel->pendingBetanoFind.match) << "\","
       << "\"ts\":" << static_cast<unsigned long long>(now) << "}}";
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

void SportlyWorkspace::PushPanelModeToPanel(SportlyPanel* panel) {
    if (!panel) return;
    const bool expanded = (m_expandedPanelId != 0 && panel->panelId == m_expandedPanelId);
    SendToPanel(panel, std::string("{\"cmd\":\"set_panel_mode\",\"expanded\":") +
                           (expanded ? "true" : "false") + "}");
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
        const double persistZoom = panel->hasSavedGridZoom ? panel->savedGridZoom : panel->zoomFactor;
        session << "{\"id\":" << panel->accountId
                << ",\"url\":\"" << JsonEscape(panel->url)
                << "\",\"zoom\":" << std::clamp(persistZoom, 0.25, 3.0) << "}";
    }
    session << "]";
    m_store->SetConfig("sportly_mv_open_panels", session.str());
}

void SportlyWorkspace::RestorePanelSession() {
    if (m_sessionRestored || !m_envReady) return;
    m_sessionRestored = true;
    if (!m_store) return;
    std::vector<std::tuple<SportlyAccount, std::wstring, double>> restore;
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
            double zoom = 0.0;
            item["zoom"].get_double().get(zoom);
            if (!std::isfinite(zoom) || zoom < 0.25 || zoom > 3.0) zoom = 0.0;
            restore.emplace_back(account, target, zoom);
        }
    } catch (...) { return; }
    // Keep the complete snapshot until all asynchronous opens finish.
    m_restoringPanels = restore.size();
    for (const auto& entry : restore) {
        CreatePanel(std::get<0>(entry), std::get<1>(entry), std::get<2>(entry), [this](bool) {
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
            m_panels.erase(it);
            break;
        }
    }
    if (m_expandedPanelId == panelId) {
        m_expandedPanelId = 0;
    }
    if (m_focusId == panelId) {
        m_focusId = m_panels.empty() ? 0 : m_panels.front()->panelId;
    }
    m_betSentAt.erase(panelId);
    m_pendingLogin.erase(std::remove(m_pendingLogin.begin(), m_pendingLogin.end(), panelId), m_pendingLogin.end());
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

void SportlyWorkspace::SetPanelZoom(SportlyPanel* panel, double zoom) {
    if (!panel || !panel->controller) return;
    const double clamped = std::clamp(std::isfinite(zoom) ? zoom : 1.0, 0.25, 3.0);
    // Update stored zoom before calling put_ZoomFactor so ZoomFactorChanged
    // does not log a duplicate change or fight programmatic zoom transitions.
    panel->zoomFactor = clamped;
    panel->controller->put_ZoomFactor(clamped);
    PushZoomToPanel(panel);
}

void SportlyWorkspace::ExpandPanel(int64_t panelId) {
    SportlyPanel* target = FindPanel(panelId);
    if (!target) return;
    if (m_expandedPanelId != 0 && m_expandedPanelId != target->panelId) {
        if (SportlyPanel* prev = FindPanel(m_expandedPanelId)) {
            if (prev->hasSavedGridZoom) {
                SetPanelZoom(prev, prev->savedGridZoom);
                prev->hasSavedGridZoom = false;
            }
        }
    }
    m_focusId = target->panelId;
    m_expandedPanelId = target->panelId;
    if (m_settings.autoZoomOnExpand && !target->hasSavedGridZoom &&
        std::abs(target->zoomFactor - 1.0) > 1e-4) {
        target->savedGridZoom = target->zoomFactor;
        target->hasSavedGridZoom = true;
        SetPanelZoom(target, 1.0);
    }
    Layout();
    for (auto& p : m_panels) PushPanelModeToPanel(p.get());
    if (target->controller) target->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    SendUiState();
}

void SportlyWorkspace::RestoreGrid() {
    if (m_expandedPanelId == 0) return;
    if (SportlyPanel* prev = FindPanel(m_expandedPanelId)) {
        if (prev->hasSavedGridZoom) {
            SetPanelZoom(prev, prev->savedGridZoom);
            prev->hasSavedGridZoom = false;
        }
    }
    m_expandedPanelId = 0;
    Layout();
    for (auto& p : m_panels) PushPanelModeToPanel(p.get());
    SendUiState();
}

void SportlyWorkspace::ToggleExpandPanel(int64_t panelId) {
    int64_t id = panelId ? panelId : m_focusId;
    if (!id && !m_panels.empty()) id = m_panels.front()->panelId;
    if (!id) return;
    if (m_expandedPanelId == id) RestoreGrid();
    else ExpandPanel(id);
}

void SportlyWorkspace::ToggleSidebar() {
    m_sideCollapsed = !m_sideCollapsed;
    if (m_store) m_store->SetConfig("sportly_mv_side_collapsed", m_sideCollapsed ? "1" : "0");
    Layout();
    SendUiState();
}

void SportlyWorkspace::FocusPanelByIndex(size_t index) {
    if (index >= m_panels.size() || !m_panels[index]) return;
    const int64_t id = m_panels[index]->panelId;
    if (m_expandedPanelId != 0 && m_expandedPanelId != id) {
        ExpandPanel(id);
        return;
    }
    m_focusId = id;
    if (m_panels[index]->controller) {
        m_panels[index]->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    }
    Layout();
    SendUiState();
}

void SportlyWorkspace::CyclePanel(int delta) {
    if (m_panels.empty()) return;
    size_t cur = 0;
    for (size_t i = 0; i < m_panels.size(); ++i) {
        if (m_panels[i] && m_panels[i]->panelId == m_focusId) { cur = i; break; }
    }
    const size_t n = m_panels.size();
    const size_t next = (delta >= 0) ? ((cur + 1) % n) : ((cur + n - 1) % n);
    FocusPanelByIndex(next);
}

void SportlyWorkspace::HookUiAccelerators(ICoreWebView2Controller* controller, bool isUiDeck) {
    if (!controller) return;
    auto alive = m_alive;
    EventRegistrationToken token{};
    controller->add_AcceleratorKeyPressed(
        Callback<ICoreWebView2AcceleratorKeyPressedEventHandler>(
            [this, alive, isUiDeck](ICoreWebView2Controller* /*sender*/, ICoreWebView2AcceleratorKeyPressedEventArgs* args) -> HRESULT {
                if (!*alive || !args) return S_OK;
                COREWEBVIEW2_KEY_EVENT_KIND kind{};
                if (FAILED(args->get_KeyEventKind(&kind))) return S_OK;
                if (kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN &&
                    kind != COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN) return S_OK;
                UINT key = 0;
                if (FAILED(args->get_VirtualKey(&key))) return S_OK;
                if (HandleAccelerator(key, isUiDeck)) {
                    args->put_Handled(TRUE);
                }
                return S_OK;
            }
        ).Get(), &token);
}

bool SportlyWorkspace::HandleAccelerator(UINT key, bool isUiDeck) {
    const bool ctrl = (GetKeyState(VK_CONTROL) & 0x8000) != 0;
    const bool shift = (GetKeyState(VK_SHIFT) & 0x8000) != 0;
    if (key == VK_F11) {
        ToggleExpandPanel(m_focusId);
        return true;
    }
    if (ctrl && shift && (key == 'E' || key == 'e')) {
        ToggleExpandPanel(m_focusId);
        return true;
    }
    if (ctrl && !shift && (key == 'B' || key == 'b')) {
        ToggleSidebar();
        return true;
    }
    if (ctrl && !shift && (key == 'L' || key == 'l')) {
        if (m_topWebView) {
            m_topWebView->PostWebMessageAsJson(L"{\"type\":\"focus_url\"}");
        }
        return true;
    }
    if (ctrl && shift && (key == 'O' || key == 'o')) {
        OpenAllAccounts();
        return true;
    }
    if (ctrl && shift && (key == 'R' || key == 'r')) {
        ReloadAll();
        return true;
    }
    if (ctrl && key == VK_TAB) {
        CyclePanel(shift ? -1 : 1);
        return true;
    }
    if (ctrl && !shift && key >= '1' && key <= '9') {
        FocusPanelByIndex(static_cast<size_t>(key - '1'));
        return true;
    }
    if (isUiDeck && key == VK_ESCAPE && m_expandedPanelId != 0) {
        RestoreGrid();
        return true;
    }
    return false;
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
        if (!p) continue;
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
            if (r.success) { m_vpsRunId = r.lastInsertRowId; m_vpsRunning = true; m_vpsDirty = true; SetTimer(m_hwnd, kVpsTimer, 1000, nullptr); VpsTick(); }
        }
        SendUiState();
    } else if (cmd == "vps_stop") {
        if (m_vpsRunning) {
            m_vpsRunning = false; m_vpsPending = false;
            if (m_hwnd) KillTimer(m_hwnd,kVpsTimer);
            if (m_store) {
                m_store->Execute("UPDATE vps_runs SET status='stopped',finished_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?", {std::to_string(m_vpsRunId)});
                m_vpsDirty = true;
            }
        }
        SendUiState();
    } else if (cmd == "vps_export") {
        if (!m_store) return;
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
    } else if (cmd == "set_side_width") {
        // Drag handles stream widths while the pointer moves; only the final
        // position is written to the store so a drag is not a burst of writes.
        const int requested = static_cast<int>(getInt("width", m_sideWidth));
        const bool commit = getBool("commit", false);
        const int w = std::clamp(requested, 220, 720);
        m_sideWidth = w;
        Layout();
        if (commit && m_store) {
            m_store->SetConfig("sportly_mv_side_width", std::to_string(w));
        }
    } else if (cmd == "reload_all") {
        ReloadAll();
    } else if (cmd == "open_all") {
        OpenAllAccounts();
    } else if (cmd == "close_all") {
        std::vector<int64_t> ids;
        for (auto& p : m_panels) if (p) ids.push_back(p->panelId);
        for (int64_t id : ids) ClosePanel(id);
        SendUiState();
    } else if (cmd == "open_panel") {
        OpenAccount(getInt("accountId", 0));
    } else if (cmd == "focus_panel") {
        int64_t id = getInt("panelId", 0);
        if (m_expandedPanelId != 0 && m_expandedPanelId != id) {
            ExpandPanel(id);
        } else {
            m_focusId = id;
            if (SportlyPanel* p = FindPanel(id)) {
                if (p->controller) p->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
            }
            Layout();
            SendUiState();
        }
    } else if (cmd == "expand_panel") {
        ExpandPanel(getInt("panelId", m_focusId));
    } else if (cmd == "restore_grid") {
        RestoreGrid();
    } else if (cmd == "toggle_expand") {
        ToggleExpandPanel(getInt("panelId", m_focusId));
    } else if (cmd == "toggle_sidebar") {
        ToggleSidebar();
    } else if (cmd == "nav_back") {
        int64_t id = getInt("panelId", m_focusId);
        if (SportlyPanel* p = FindPanel(id)) {
            if (p->webView) p->webView->GoBack();
        }
    } else if (cmd == "nav_forward") {
        int64_t id = getInt("panelId", m_focusId);
        if (SportlyPanel* p = FindPanel(id)) {
            if (p->webView) p->webView->GoForward();
        }
    } else if (cmd == "set_zoom") {
        const bool applyAll = getBool("applyAll", false);
        const double absZoom = getNum("zoom", 0.0);
        const double delta = getNum("delta", 0.0);
        if (applyAll) {
            SportlyPanel* ref = FindPanel(m_focusId);
            if (!ref && !m_panels.empty()) ref = m_panels.front().get();
            const double base = ref ? ref->zoomFactor : 1.0;
            const double target = (absZoom > 0.0) ? absZoom : (base + delta);
            const double clamped = std::clamp(std::round(target * 100.0) / 100.0, 0.25, 3.0);
            for (auto& p : m_panels) {
                if (!p) continue;
                p->hasSavedGridZoom = false;
                SetPanelZoom(p.get(), clamped);
            }
            SavePanelSession();
            SendUiState();
        } else {
            int64_t id = getInt("panelId", m_focusId);
            if (SportlyPanel* p = FindPanel(id)) {
                const double target = (absZoom > 0.0) ? absZoom : (p->zoomFactor + delta);
                const double clamped = std::clamp(std::round(target * 100.0) / 100.0, 0.25, 3.0);
                SetPanelZoom(p, clamped);
                SavePanelSession();
                SendUiState();
            }
        }
    } else if (cmd == "focus_cycle") {
        CyclePanel(static_cast<int>(getInt("delta", 1)));
    } else if (cmd == "focus_index") {
        int64_t idx = getInt("index", -1);
        if (idx >= 0) FocusPanelByIndex(static_cast<size_t>(idx));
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
    } else if (cmd == "reset_slip_all") {
        BroadcastBet("reset_slip");
        AddLog(L"Clear slip sent to all panels.");
    } else if (cmd == "open_betano") {
        int64_t id = getInt("panelId", m_focusId);
        if (SportlyPanel* p = FindPanel(id)) {
            SendToPanel(p, "{\"cmd\":\"get_fixture\"}");
        } else {
            SendToUi("{\"type\":\"toast\",\"tone\":\"warn\",\"message\":\"Select a SportyBet or Football.com panel first.\"}");
        }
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
            SendToUi(std::string("{\"type\":\"account_saved\",\"ok\":") + (ok ? "true" : "false") +
                     ",\"id\":" + std::to_string(id) + "}");
            SendToUi(std::string("{\"type\":\"toast\",\"message\":\"") +
                     (ok ? "Account saved" : "Could not save account") + "\"}");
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
        std::string storeKey;
        std::string storeVal;
        auto nonNeg = [](double v) { return (std::isfinite(v) && v >= 0.0) ? v : 0.0; };
        if (k == "syncScroll") { m_settings.syncScroll = getBool("value", true); storeKey = "sync_scroll"; storeVal = m_settings.syncScroll ? "1" : "0"; }
        else if (k == "directBet") { m_settings.directBet = getBool("value", true); storeKey = "direct_bet"; storeVal = m_settings.directBet ? "1" : "0"; }
        else if (k == "autoLogin") { m_settings.autoLogin = getBool("value", true); storeKey = "auto_login"; storeVal = m_settings.autoLogin ? "1" : "0"; }
        else if (k == "autoRebet") { m_settings.autoRebet = getBool("value", false); storeKey = "auto_reset"; storeVal = m_settings.autoRebet ? "1" : "0"; }
        else if (k == "maxStake") { m_settings.maxStake = nonNeg(getNum("value", 0)); storeKey = "max_stake"; storeVal = std::to_string(m_settings.maxStake); }
        else if (k == "minStake") { m_settings.minStake = nonNeg(getNum("value", 0)); storeKey = "min_stake"; storeVal = std::to_string(m_settings.minStake); }
        else if (k == "profitCap") { m_settings.profitCap = nonNeg(getNum("value", 0)); storeKey = "profit_cap"; storeVal = std::to_string(m_settings.profitCap); }
        else if (k == "rebetEnabled") { m_settings.rebetEnabled = getBool("value", false); storeKey = "rebet"; storeVal = m_settings.rebetEnabled ? "1" : "0"; }
        else if (k == "resetIntervalMs") {
            const double raw = getNum("value", 400);
            m_settings.resetIntervalMs = std::clamp(static_cast<int>(std::isfinite(raw) ? raw : 400.0), 40, 60000);
            storeKey = "reset_ms";
            storeVal = std::to_string(m_settings.resetIntervalMs);
        }
        else if (k == "autoZoomOnExpand") {
            m_settings.autoZoomOnExpand = getBool("value", true);
            storeKey = "auto_zoom_expand";
            storeVal = m_settings.autoZoomOnExpand ? "1" : "0";
        }
        else if (k == "gridCols") {
            m_settings.gridCols = std::clamp(static_cast<int>(getNum("value", 0)), 0, 4);
            storeKey = "grid_cols";
            storeVal = std::to_string(m_settings.gridCols);
            Layout();
        }
        else if (k == "defaultZoom") {
            const double z = getNum("value", 1.0);
            m_settings.defaultZoom = std::clamp(std::isfinite(z) ? z : 1.0, 0.25, 3.0);
            storeKey = "default_zoom";
            storeVal = std::to_string(m_settings.defaultZoom);
        }
        else if (k == "sideCollapsed") {
            m_sideCollapsed = getBool("value", false);
            storeKey = "side_collapsed";
            storeVal = m_sideCollapsed ? "1" : "0";
            Layout();
        }
        else if (k == "loadEngineExtension") {
            m_settings.loadEngineExtension = getBool("value", true);
            storeKey = "engine_ext";
            storeVal = m_settings.loadEngineExtension ? "1" : "0";
        }
        else return;

        if (m_store) {
            m_store->SetConfig("sportly_mv_" + storeKey, storeVal);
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

        // Panels have separate profiles, so chrome.tabs cannot relay between them.
        // Use the actual WebView URL, never a page-provided status URL.
        auto siteHost = [](SportlyPanel* p, const std::wstring& domain) {
            wil::unique_cotaskmem_string source;
            if (!p || !p->webView || FAILED(p->webView->get_Source(&source)) || !source) return false;
            std::wstring url(source.get());
            if (url.rfind(L"https://", 0) != 0) return false;
            auto end = url.find_first_of(L"/:?#", 8);
            auto host = url.substr(8, end == std::wstring::npos ? end : end - 8);
            std::transform(host.begin(), host.end(), host.begin(), [](wchar_t ch) {
                return static_cast<wchar_t>(std::towlower(static_cast<wint_t>(ch)));
            });
            return host == domain || (host.size() > domain.size() &&
                host.ends_with(L"." + domain));
        };

        if (type == "sync_signal") {
            // Master panel -> follower panels on the SAME platform
            // (SportyBet -> SportyBet, football.com -> football.com). There
            // is no WebSocket sync hub inside Feather, so master sync
            // actions must travel this relay or they never reach the
            // followers. An API_ORDER payload carries the full selection,
            // so follower panels do not need the game page open. Only the
            // whitelisted sync actions are relayed.
            if (json.size() > 65536) return;
            const bool fromSporty = siteHost(panel, L"sportybet.com");
            const bool fromFootball = !fromSporty && siteHost(panel, L"football.com");
            if (!fromSporty && !fromFootball) return;
            const std::wstring domain = fromSporty ? L"sportybet.com" : L"football.com";
            simdjson::ondemand::object payload;
            if (doc["payload"].get_object().get(payload) != simdjson::SUCCESS) return;
            std::string_view action;
            if (payload["action"].get_string().get(action) != simdjson::SUCCESS) return;
            static const char* const kSyncActions[] = {
                "API_ORDER", "STRIKE", "ATTACK", "DANGEROUS", "CONFIRM",
                "RESET", "SELECT_OUTCOME", "DESELECT_OUTCOME", "STAKE",
                "PLACE", "MIRROR_CONFIRM", "CONFIRM_CANCEL", "BIND_MARKET",
                "CONFIG", "TELEMETRY", "AUX_PICK", "AUX_SYNC_REQ"
            };
            bool allowed = false;
            for (const char* known : kSyncActions) {
                if (action == known) { allowed = true; break; }
            }
            if (!allowed) return;
            simdjson::ondemand::object order;
            if (payload["payload"].get_object().get(order) != simdjson::SUCCESS) return;
            if (action == "AUX_SYNC_REQ") {
                const std::string& cached = fromSporty ? m_sportyAuxPayload : m_footballAuxPayload;
                if (!cached.empty()) {
                    SendToPanel(panel, cached);
                }
                return;
            }
            if (action == "AUX_PICK") {
                double updatedAt = 0.0;
                double parsedTs = 0.0;
                if (order["updatedAt"].get_double().get(parsedTs) == simdjson::SUCCESS &&
                    std::isfinite(parsedTs) && parsedTs >= 0.0) {
                    updatedAt = parsedTs;
                }
                std::string& cachedPayload = fromSporty ? m_sportyAuxPayload : m_footballAuxPayload;
                double& cachedTs = fromSporty ? m_sportyAuxUpdatedAt : m_footballAuxUpdatedAt;
                if (updatedAt > 0.0 && updatedAt < cachedTs) {
                    return;
                }
                cachedPayload = json;
                if (updatedAt > 0.0) cachedTs = updatedAt;
                if (m_store) {
                    m_store->SetConfig(fromSporty ? "sportly_aux_sportybet" : "sportly_aux_football", cachedPayload);
                    m_store->SetConfig(fromSporty ? "sportly_aux_sportybet_ts" : "sportly_aux_football_ts",
                                       std::to_string(cachedTs));
                }
            }
            int relayed = 0;
            for (auto& target : m_panels) {
                if (target.get() != panel && siteHost(target.get(), domain)) {
                    SendToPanel(target.get(), json);
                    ++relayed;
                }
            }
            AddLog(panel->label + L": " + Utf8ToWide(std::string(action)) +
                   L" signal relayed to " + std::to_wstring(relayed) +
                   L" " + domain + L" panel(s)");
        } else if (type == "open_betano") {
            const bool fromSporty = siteHost(panel, L"sportybet.com");
            const bool fromFootball = !fromSporty && siteHost(panel, L"football.com");
            if (!fromSporty && !fromFootball) return;
            simdjson::ondemand::object payload;
            if (doc["payload"].get_object().get(payload) != simdjson::SUCCESS) return;
            std::string_view sv;
            std::wstring home, away, match;
            if (payload["home"].get_string().get(sv) == simdjson::SUCCESS) home = Utf8ToWide(std::string(sv));
            if (payload["away"].get_string().get(sv) == simdjson::SUCCESS) away = Utf8ToWide(std::string(sv));
            if (payload["match"].get_string().get(sv) == simdjson::SUCCESS) match = Utf8ToWide(std::string(sv));
            OpenBetanoForFixture(home, away, match);
        } else if (type == "fixture_signal") {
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
            // Betano goal/clock/odds-lock signals go to both platforms:
            // SportyBet and football.com panels each filter by fixture.
            for (auto& target : m_panels) {
                if (target.get() != panel &&
                    (siteHost(target.get(), L"sportybet.com") ||
                     siteHost(target.get(), L"football.com"))) {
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
            PushZoomToPanel(panel);
            PushPanelModeToPanel(panel);
            PushPendingBetanoFind(panel);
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

                if (cmd == "get_fixture") {
                    std::wstring home, away, match;
                    simdjson::ondemand::object fixObj;
                    if (doc["fixture"].get_object().get(fixObj) == simdjson::SUCCESS) {
                        std::string_view sv;
                        if (fixObj["home"].get_string().get(sv) == simdjson::SUCCESS) home = Utf8ToWide(std::string(sv));
                        if (fixObj["away"].get_string().get(sv) == simdjson::SUCCESS) away = Utf8ToWide(std::string(sv));
                        if (fixObj["match"].get_string().get(sv) == simdjson::SUCCESS) match = Utf8ToWide(std::string(sv));
                    }
                    if ((home.empty() || away.empty()) && !panel->title.empty()) {
                        SplitFixtureText(panel->title, home, away, match);
                    }
                    OpenBetanoForFixture(home, away, match);
                    return;
                }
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
    if (!std::isfinite(y)) return;
    static ULONGLONG last = 0;
    ULONGLONG now = GetTickCount64();
    if (now - last < 45) return;
    last = now;

    int iy = static_cast<int>(std::clamp(y, 0.0, 10000000.0));
    std::string msg = "{\"cmd\":\"scroll_to\",\"y\":" + std::to_string(iy) + "}";
    for (auto& p : m_panels) {
        if (!p || p.get() == source) continue;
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
    if (m_topWebView || m_sideWebView) SendToUi(BuildStateJson());
}

void SportlyWorkspace::VpsResult(bool ok, const std::string& detail) {
    if (!m_vpsRunning) return;
    if (m_store) {
        m_store->Execute("INSERT INTO vps_checks(run_id,seq,utc,elapsed_ms,disconnected,ok,detail) VALUES (?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'),?,?,?,?)",
            {std::to_string(m_vpsRunId),std::to_string(++m_vpsSequence),std::to_string(GetTickCount64()-m_vpsStarted),m_vpsDisconnected ? "1" : "0",ok ? "1" : "0",detail});
        m_vpsDirty = true;
    }
    SendUiState();
}

void SportlyWorkspace::VpsTick() {
    if (!m_vpsRunning) return;
    const ULONGLONG now = GetTickCount64();
    if (m_vpsMinutes > 0 && now-m_vpsStarted >= static_cast<ULONGLONG>(m_vpsMinutes)*60000) {
        m_vpsRunning=false; m_vpsPending=false;
        if (m_hwnd) KillTimer(m_hwnd,kVpsTimer);
        if (m_store) {
            m_store->Execute("UPDATE vps_runs SET status='finished',finished_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?",{std::to_string(m_vpsRunId)});
            m_vpsDirty = true;
        }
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
    auto alive = m_alive;
    const std::wstring setup=L"(function(){var x=document.getElementById('vpsFixture');if(!x){x=document.createElement('input');x.id='vpsFixture';x.style.cssText='position:absolute;left:2px;top:2px;width:8px;height:8px;opacity:.01';document.body.appendChild(x)}x.value='';x.focus();return true})()";
    m_topWebView->ExecuteScript(setup.c_str(),
        Callback<ICoreWebView2ExecuteScriptCompletedHandler>([this, alive](HRESULT hr,LPCWSTR) -> HRESULT {
            if (!*alive || !m_vpsRunning || !m_vpsPending) return S_OK;
            if (FAILED(hr)) { m_vpsPending=false; VpsResult(false,"fixture setup failed"); return S_OK; }
            const wchar_t* method=L"Input.dispatchKeyEvent";
            const wchar_t* params=L"{\"type\":\"char\",\"text\":\"v\"}";
            m_topWebView->CallDevToolsProtocolMethod(method,params,
                Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>([this, alive](HRESULT inputHr,LPCWSTR) -> HRESULT {
                    if (!*alive || !m_vpsRunning || !m_vpsPending) return S_OK;
                    if (FAILED(inputHr)) { m_vpsPending=false; VpsResult(false,"browser input failed"); return S_OK; }
                    m_topWebView->ExecuteScript(L"document.getElementById('vpsFixture')?.value==='v'",
                        Callback<ICoreWebView2ExecuteScriptCompletedHandler>([this, alive](HRESULT verifyHr,LPCWSTR value) -> HRESULT {
                            if (!*alive || !m_vpsRunning || !m_vpsPending) return S_OK;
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
    if (!m_store) return "{\"running\":false,\"stats\":[],\"run\":[],\"checks\":[]}";
    if (m_vpsDirty || m_vpsCacheJson.empty()) {
        auto run=m_store->Query("SELECT id,started_utc,finished_utc,status,duration_min FROM vps_runs ORDER BY id DESC LIMIT 1",{});
        auto checks=m_store->Query("SELECT seq,utc,elapsed_ms,disconnected,ok,detail FROM vps_checks WHERE run_id=(SELECT id FROM vps_runs ORDER BY id DESC LIMIT 1) ORDER BY seq DESC LIMIT 30",{});
        auto stats=m_store->Query("SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN ok=0 THEN 1 ELSE 0 END),0) AS failures, COALESCE(SUM(CASE WHEN disconnected=1 THEN 1 ELSE 0 END),0) AS disconnected_checks, COALESCE(MAX(gap),0) AS max_gap_ms, COALESCE(MAX(CASE WHEN disconnected=1 THEN elapsed_ms END)-MIN(CASE WHEN disconnected=1 THEN elapsed_ms END),0) AS disconnected_span_ms FROM (SELECT ok,disconnected,elapsed_ms-LAG(elapsed_ms) OVER (ORDER BY seq) AS gap FROM vps_checks WHERE run_id=(SELECT id FROM vps_runs ORDER BY id DESC LIMIT 1))",{});
        m_vpsCacheJson = "\"stats\":"+(stats.success?stats.jsonResult:"[]")+
          ",\"run\":"+(run.success?run.jsonResult:"[]")+
          ",\"checks\":"+(checks.success?checks.jsonResult:"[]");
        m_vpsDirty = false;
    }
    return "{\"running\":"+std::string(m_vpsRunning?"true":"false")+","+m_vpsCacheJson+"}";
}

std::string SportlyWorkspace::BuildStateJson() {
    std::ostringstream ss;
    ss << "{\"type\":\"state\",\"focusId\":" << m_focusId
       << ",\"expandedPanelId\":" << m_expandedPanelId
       << ",\"sideCollapsed\":" << (m_sideCollapsed ? "true" : "false")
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
           << "\",\"balance\":" << FiniteOrZero(p->balance)
           << ",\"odds\":[";
        for (size_t k = 0; k < p->odds.size(); ++k) {
            if (k) ss << ",";
            ss << FiniteOrZero(p->odds[k]);
        }
        ss << "],\"betMs\":" << p->lastBetMs
           << ",\"rttMs\":" << p->lastRoundTripMs
           << ",\"hasBetTiming\":" << (p->hasBetTiming ? "true" : "false")
           << ",\"zoom\":" << std::clamp(p->zoomFactor, 0.25, 3.0)
           << ",\"canGoBack\":" << (p->canGoBack ? "true" : "false")
           << ",\"canGoForward\":" << (p->canGoForward ? "true" : "false")
           << ",\"ready\":" << (p->ready ? "true" : "false") << "}";
    }
    ss << "]";
    return ss.str();
}

std::string SportlyWorkspace::BuildSettingsJson() {
    std::ostringstream ss;
    ss << std::fixed << std::setprecision(2);
    ss << "{\"syncScroll\":" << (m_settings.syncScroll ? "true" : "false")
       << ",\"directBet\":" << (m_settings.directBet ? "true" : "false")
       << ",\"autoLogin\":" << (m_settings.autoLogin ? "true" : "false")
       << ",\"loadEngineExtension\":" << (m_settings.loadEngineExtension ? "true" : "false")
       << ",\"maxStake\":" << FiniteOrZero(m_settings.maxStake)
       << ",\"minStake\":" << FiniteOrZero(m_settings.minStake)
       << ",\"profitCap\":" << FiniteOrZero(m_settings.profitCap)
       << ",\"rebetEnabled\":" << (m_settings.rebetEnabled ? "true" : "false")
       << ",\"resetIntervalMs\":" << std::clamp(m_settings.resetIntervalMs, 40, 60000)
       << ",\"autoRebet\":" << (m_settings.autoRebet ? "true" : "false")
       << ",\"autoZoomOnExpand\":" << (m_settings.autoZoomOnExpand ? "true" : "false")
       << ",\"gridCols\":" << std::clamp(m_settings.gridCols, 0, 4)
       << ",\"defaultZoom\":" << std::clamp(m_settings.defaultZoom, 0.25, 3.0)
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
