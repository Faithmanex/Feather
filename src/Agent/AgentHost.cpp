#include "Agent/AgentHost.h"
#include "Agent/AgentNetwork.h"

#include <wrl/client.h>
#include <wrl/event.h>

#include <cstdio>
#include <fstream>
#include <memory>
#include <sstream>
#include <thread>
#include <vector>

#include "simdjson.h"

using namespace Microsoft::WRL;

namespace Feather {
// Defined in main.cpp.
extern void Log(const std::string& msg);
}

namespace Feather {
namespace {
struct NetworkResult {
    AgentHost::Done done;
    bool ok;
    std::string json;
};

std::wstring Widen(const std::string& s) {
    if (s.empty()) return {};
    int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
    std::wstring out(static_cast<size_t>(n), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), n);
    return out;
}

std::string Narrow(const std::wstring& s) {
    if (s.empty()) return {};
    int n = WideCharToMultiByte(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0, nullptr, nullptr);
    std::string out(static_cast<size_t>(n), '\0');
    WideCharToMultiByte(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), n, nullptr, nullptr);
    return out;
}

std::string JsonEscape(const std::string& in) {
    std::string out;
    out.reserve(in.size() + 8);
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
                    snprintf(buf, sizeof(buf), "\\u%04x", c);
                    out += buf;
                } else {
                    out += static_cast<char>(c);
                }
        }
    }
    return out;
}

std::string Base64(const std::vector<unsigned char>& data) {
    static const char* kAlphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string out;
    out.reserve(((data.size() + 2) / 3) * 4);
    size_t i = 0;
    while (i + 2 < data.size()) {
        unsigned v = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
        out += kAlphabet[(v >> 18) & 63];
        out += kAlphabet[(v >> 12) & 63];
        out += kAlphabet[(v >> 6) & 63];
        out += kAlphabet[v & 63];
        i += 3;
    }
    if (i + 1 == data.size()) {
        unsigned v = data[i] << 16;
        out += kAlphabet[(v >> 18) & 63];
        out += kAlphabet[(v >> 12) & 63];
        out += "==";
    } else if (i + 2 == data.size()) {
        unsigned v = (data[i] << 16) | (data[i + 1] << 8);
        out += kAlphabet[(v >> 18) & 63];
        out += kAlphabet[(v >> 12) & 63];
        out += kAlphabet[(v >> 6) & 63];
        out += '=';
    }
    return out;
}

bool ReadTextFile(const std::wstring& path, std::string& out) {
    std::ifstream file(path, std::ios::binary);
    if (!file) return false;
    std::ostringstream ss;
    ss << file.rdbuf();
    out = ss.str();
    return !out.empty();
}

std::string StrArg(simdjson::dom::object& obj, const char* key, const std::string& dflt = {}) {
    std::string_view sv;
    if (obj[key].get_string().get(sv) == simdjson::SUCCESS) return std::string(sv);
    return dflt;
}

int64_t IntArg(simdjson::dom::object& obj, const char* key, int64_t dflt) {
    int64_t v = 0;
    if (obj[key].get_int64().get(v) == simdjson::SUCCESS) return v;
    return dflt;
}

} // namespace

void AgentHost::DeliverNetworkResult(LPARAM payload) {
    std::unique_ptr<NetworkResult> result(reinterpret_cast<NetworkResult*>(payload));
    if (result) result->done(result->ok, result->json);
}

/* ------------------------------------------------------------- registry */

void AgentHost::Attach(int64_t panelId, ICoreWebView2* webView, const std::string& label,
                       const std::string& site, const std::string& url) {
    if (!webView) return;
    Panel& panel = m_panels[panelId];
    panel.id = panelId;
    panel.webView = webView;
    panel.label = label;
    panel.site = site;
    panel.url = url;
    panel.title = label;
    if (m_focus == 0) m_focus = panelId;
    Log("AgentHost: attached panel " + std::to_string(panelId) + " (" + label + ")");
    InjectPageAgent(panel);
}

void AgentHost::Detach(int64_t panelId) {
    m_panels.erase(panelId);
    if (m_focus == panelId) {
        m_focus = m_panels.empty() ? 0 : m_panels.begin()->first;
    }
}

void AgentHost::UpdateMeta(int64_t panelId, const std::string& url, const std::string& title) {
    if (Panel* p = Find(panelId)) {
        if (!url.empty()) p->url = url;
        if (!title.empty()) p->title = title;
    }
}

AgentHost::Panel* AgentHost::Find(int64_t id) {
    auto it = m_panels.find(id);
    return it == m_panels.end() ? nullptr : &it->second;
}

const AgentHost::Panel* AgentHost::Find(int64_t id) const {
    auto it = m_panels.find(id);
    return it == m_panels.end() ? nullptr : &it->second;
}

std::string AgentHost::PanelsJson() const {
    std::string out = "[";
    bool first = true;
    for (const auto& [id, panel] : m_panels) {
        if (!first) out += ",";
        first = false;
        out += "{\"panelId\":" + std::to_string(id);
        out += ",\"label\":\"" + JsonEscape(panel.label) + "\"";
        out += ",\"site\":\"" + JsonEscape(panel.site) + "\"";
        out += ",\"url\":\"" + JsonEscape(panel.url) + "\"";
        out += ",\"title\":\"" + JsonEscape(panel.title) + "\"";
        out += ",\"focused\":";
        out += (id == m_focus ? "true" : "false");
        out += "}";
    }
    out += "]";
    return out;
}

/* ------------------------------------------------------------ injection */

// A script that is read from agent-panel/lib and installed into every document.
// The page agent is generic; the sportsbook bundle is Feather's knowledge of
// SportyBet and the SB Fast Bet HUD, and lives here rather than in the shared
// browser-cowork/lib exactly because the extension has no use for it.
static void InstallScript(ICoreWebView2* webView, const std::string& source) {
    std::wstring wide = Widen(source);
    webView->AddScriptToExecuteOnDocumentCreated(
        wide.c_str(),
        Callback<ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler>(
            [](HRESULT, LPCWSTR) -> HRESULT { return S_OK; }
        ).Get());
    webView->ExecuteScript(
        wide.c_str(),
        Callback<ICoreWebView2ExecuteScriptCompletedHandler>(
            [](HRESULT, LPCWSTR) -> HRESULT { return S_OK; }
        ).Get());
}

void AgentHost::InjectPageAgent(Panel& panel) {
    if (!panel.webView || panel.injected) return;
    panel.injected = true;

    std::string source;
    if (!ReadTextFile(m_root + L"\\agent-panel\\lib\\page-agent.js", source)) {
        // Without the page agent the agent can still navigate and open panels,
        // but it cannot observe or click. Say so once instead of failing per call.
        if (!m_injectWarned) {
            m_injectWarned = true;
            Log("AgentHost: agent-panel\\lib\\page-agent.js not found; page tools disabled");
        }
        return;
    }

    // Register for every future document, then install into the current one.
    // The scripts are idempotent, so running them twice is harmless.
    InstallScript(panel.webView.get(), source);

    // Optional: the page agent alone is enough to browse and click. The
    // sportsbook bundle adds MATCH, the HUD readouts and market binding, and
    // only exists for SportyBet/Betano pages.
    std::string sportsbook;
    if (ReadTextFile(m_root + L"\\agent-panel\\lib\\sportsbook.js", sportsbook)) {
        InstallScript(panel.webView.get(), sportsbook);
    } else if (!m_sportsbookWarned) {
        m_sportsbookWarned = true;
        Log("AgentHost: agent-panel\\lib\\sportsbook.js not found; HUD tools disabled");
    }
}

/* ---------------------------------------------------------- primitives */

void AgentHost::Cdp(int64_t panelId, const std::string& method, const std::string& params, Done done) {
    Panel* panel = Find(panelId);
    if (!panel || !panel->webView) {
        done(false, "\"No such panel\"");
        return;
    }
    std::wstring wideMethod = Widen(method);
    std::wstring wideParams = Widen(params.empty() ? "{}" : params);
    panel->webView->CallDevToolsProtocolMethod(
        wideMethod.c_str(), wideParams.c_str(),
        Callback<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler>(
            [done](HRESULT hr, LPCWSTR json) -> HRESULT {
                if (FAILED(hr)) {
                    done(false, "\"CDP call failed\"");
                    return S_OK;
                }
                std::string result = json ? Narrow(json) : "null";
                done(true, result.empty() ? "null" : result);
                return S_OK;
            }
        ).Get());
}

void AgentHost::Screenshot(int64_t panelId, Done done) {
    Panel* panel = Find(panelId);
    if (!panel || !panel->webView) {
        done(false, "\"No such panel\"");
        return;
    }

    wil::com_ptr<IStream> stream;
    if (FAILED(CreateStreamOnHGlobal(nullptr, TRUE, &stream)) || !stream) {
        done(false, "\"Could not allocate preview stream\"");
        return;
    }

    panel->webView->CapturePreview(
        COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_JPEG, stream.get(),
        Callback<ICoreWebView2CapturePreviewCompletedHandler>(
            [stream, done](HRESULT hr) -> HRESULT {
                if (FAILED(hr)) {
                    done(false, "\"CapturePreview failed\"");
                    return S_OK;
                }
                LARGE_INTEGER zero{};
                stream->Seek(zero, STREAM_SEEK_SET, nullptr);

                std::vector<unsigned char> bytes;
                char buffer[64 * 1024];
                ULONG read = 0;
                while (SUCCEEDED(stream->Read(buffer, sizeof(buffer), &read)) && read > 0) {
                    bytes.insert(bytes.end(), buffer, buffer + read);
                }
                if (bytes.empty()) {
                    done(false, "\"Empty preview\"");
                    return S_OK;
                }
                std::string dataUrl = "\"data:image/jpeg;base64," + Base64(bytes) + "\"";
                done(true, dataUrl);
                return S_OK;
            }
        ).Get());
}

/* ----------------------------------------------------------------- tools */

void AgentHost::Call(const std::string& tool, const std::string& argsJson, Done done) {
    simdjson::dom::parser parser;
    simdjson::dom::element doc;
    if (parser.parse(argsJson.empty() ? "{}" : argsJson).get(doc) != simdjson::SUCCESS) {
        done(false, "\"Arguments were not valid JSON\"");
        return;
    }
    simdjson::dom::object args = doc.get_object();

    int64_t panelId = IntArg(args, "panelId", 0);
    if (panelId == 0) panelId = m_focus;

    if (tool == "panels") {
        done(true, PanelsJson());
        return;
    }

    if (tool == "ai_key_status") {
        const std::string provider = StrArg(args, "provider");
        done(true, std::string("{\"hasKey\":") + (HasAgentKey(provider) ? "true" : "false") + "}");
        return;
    }
    if (tool == "ai_key_save") {
        const std::string provider = StrArg(args, "provider");
        const std::string key = StrArg(args, "key");
        const bool saved = SaveAgentKey(provider, key);
        done(saved, saved ? "{\"saved\":true}" : "\"Could not save the API key\"");
        return;
    }
    if (tool == "ai_request") {
        const std::string provider = StrArg(args, "provider");
        const std::string model = StrArg(args, "model");
        const std::string body = StrArg(args, "body");
        const HWND window = m_dispatchWindow;
        if (!window || !IsWindow(window)) { done(false, "\"Agent is not ready\""); return; }
        std::thread([provider, model, body, window, done = std::move(done)]() mutable {
            auto result = std::make_unique<NetworkResult>();
            result->done = std::move(done);
            result->json = AgentProviderRequest(provider, model, body);
            result->ok = true;
            NetworkResult* raw = result.release();
            if (!PostMessageW(window, AgentHost::kNetworkResultMessage, 0,
                              reinterpret_cast<LPARAM>(raw))) delete raw;
        }).detach();
        return;
    }

    if (tool == "cdp") {
        std::string method = StrArg(args, "method");
        std::string params = StrArg(args, "params");
        if (method.empty()) {
            done(false, "\"cdp needs a method\"");
            return;
        }
        if (Find(panelId) == nullptr) {
            done(false, "\"No panel is focused\"");
            return;
        }
        Cdp(panelId, method, params, std::move(done));
        return;
    }

    if (tool == "screenshot") {
        if (Find(panelId) == nullptr) {
            done(false, "\"No panel is focused\"");
            return;
        }
        Screenshot(panelId, std::move(done));
        return;
    }

    // Everything else is an app-level command (open/close/focus/navigate/...)
    // handled by the workspace, which already owns that logic.
    if (m_app) {
        std::string result = m_app(tool, argsJson);
        if (result.empty()) {
            done(false, "\"Unknown tool\"");
        } else {
            done(true, result);
        }
        return;
    }
    done(false, "\"Unknown tool\"");
}

} // namespace Feather
