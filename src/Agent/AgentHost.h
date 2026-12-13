#pragma once

// AgentHost: the native half of the in-app agent.
//
// It deliberately implements almost nothing itself — evaluate a script in a
// panel, pass a CDP command through, capture a preview, list/open/close panels.
// Every decision about *what* to click lives in agent-panel/*.js, where it can
// be read, diffed and unit-tested without recompiling C++.
//
// This mirrors the Chrome extension's split: background.js is the privileged
// executor, the side panel holds the loop. Here the host is the executor and
// the agent panel holds the loop.

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <objbase.h>
#include <cstdint>
#include <functional>
#include <map>
#include <string>

#include "WebView2.h"
#include "wil/com.h"

namespace Feather {

class AgentHost {
public:
    // Receives a JSON *value* (object/array/string/number) as text.
    using Done = std::function<void(bool ok, const std::string& json)>;

    // Root directory, so the host can find lib/page-agent.js to inject.
    void SetRootDir(const std::wstring& dir) { m_root = dir; }
    void SetDispatchWindow(HWND hwnd) { m_dispatchWindow = hwnd; }
    static constexpr UINT kNetworkResultMessage = WM_APP + 43;
    static void DeliverNetworkResult(LPARAM payload);

    // Register a WebView2 panel the agent may operate.
    void Attach(int64_t panelId, ICoreWebView2* webView,
                const std::string& label, const std::string& site, const std::string& url);
    void Detach(int64_t panelId);

    void SetFocus(int64_t panelId) { m_focus = panelId; }
    int64_t Focus() const noexcept { return m_focus; }

    // App-level commands (open/close/navigate/reorder) are handled by the
    // workspace, which already owns that logic on its message bus.
    void SetAppHandler(std::function<std::string(const std::string& cmd, const std::string& argsJson)> fn) {
        m_app = std::move(fn);
    }

    // Metadata refresh after navigation/title changes.
    void UpdateMeta(int64_t panelId, const std::string& url, const std::string& title);

    std::string PanelsJson() const;

    // The single entry point used by the agent panel.
    void Call(const std::string& tool, const std::string& argsJson, Done done);

private:
    struct Panel {
        int64_t id{0};
        wil::com_ptr<ICoreWebView2> webView;
        std::string label;
        std::string site;
        std::string url;
        std::string title;
        bool injected{false};
    };

    Panel* Find(int64_t id);
    const Panel* Find(int64_t id) const;

    void InjectPageAgent(Panel& panel);
    void Cdp(int64_t panelId, const std::string& method, const std::string& params, Done done);
    void Screenshot(int64_t panelId, Done done);

    std::map<int64_t, Panel> m_panels;
    std::wstring m_root;
    HWND m_dispatchWindow{nullptr};
    std::function<std::string(const std::string&, const std::string&)> m_app;
    int64_t m_focus{0};
    bool m_injectWarned{false};
  bool m_sportsbookWarned{false};
};

} // namespace Feather
