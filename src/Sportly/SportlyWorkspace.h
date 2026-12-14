#pragma once

#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <objbase.h>
#include <string>
#include <string_view>
#include <vector>
#include <memory>
#include <functional>
#include <mutex>
#include <unordered_map>
#include <unordered_set>
#include "WebView2.h"
#include "WebView2EnvironmentOptions.h"
#include "wil/com.h"
#include "Agent/AgentHost.h"
#include "Agent/AgentPairServer.h"
#include "Storage/SqliteStore.h"

namespace Feather {

struct SportlyAccount {
    int64_t id{0};
    std::wstring label;
    std::wstring phone;
    std::wstring password;
    std::wstring site{L"sportybet"};
    std::wstring startUrl;
    bool enabled{true};
};

struct SportlyPanel {
    int64_t panelId{0};
    int64_t accountId{0};
    int index{0};
    std::wstring label;
    std::wstring site;
    std::wstring url;
    std::wstring title;
    std::wstring status{L"loading"};
    double balance{0.0};
    std::vector<double> odds;
    int lastBetMs{0};
    int lastRoundTripMs{0};
    bool hasBetTiming{false};
    bool ready{false};
    bool retried{false};
    bool manualLoginPending{false};
    double zoomFactor{1.0};
    // WebView2 resets the document zoom to 1.0 on every navigation and reports
    // it through ZoomFactorChanged, which used to clobber the user's zoom
    // before NavigationCompleted could re-apply it. Track the navigation window
    // so that reset is recognised and ignored.
    bool zoomNavigating{false};
    ULONGLONG zoomNavAt{0};
    wil::com_ptr<ICoreWebView2Controller> controller;
    wil::com_ptr<ICoreWebView2> webView;
    EventRegistrationToken tokenMessage{};
    EventRegistrationToken tokenNavCompleted{};
    EventRegistrationToken tokenNavStarting{};
    EventRegistrationToken tokenSourceChanged{};
    EventRegistrationToken tokenTitleChanged{};
    EventRegistrationToken tokenZoomChanged{};
};

struct SportlySettings {
    bool syncScroll{false};
    // Optional Chromium HTTP/SOCKS proxy (scheme://host:port). Read at startup
    // when the WebView2 environment is created, so changes apply on restart.
    std::wstring proxyUrl;
    bool directBet{true};
    bool autoLogin{true};
    bool loadEngineExtension{true};
    // Stake caps pushed to every panel's extension. 0 = leave that extension's
    // own cap in place (the HUD value wins); any other value overrides it.
    double maxStake{0.0};
    double minStake{0.0};
    // Fixed net-profit target (NGN) pushed to every panel's HUD. 0 = leave each
    // extension's own profit cap in place.
    double profitCap{0.0};
    bool rebetEnabled{false};
    int resetIntervalMs{400};
    bool autoRebet{false};
};

// Native, tab-free "Sportly Multiview" workspace.
// Owns a docked HTML control deck (top bar + left sidebar) and one isolated
// WebView2 panel per betting account. Panels live in distinct WebView2
// profiles so each account keeps its own cookies/localStorage/login session.
class SportlyWorkspace {
public:
    SportlyWorkspace(HWND parent, std::shared_ptr<SqliteStore> store);
    ~SportlyWorkspace();

    SportlyWorkspace(const SportlyWorkspace&) = delete;
    SportlyWorkspace& operator=(const SportlyWorkspace&) = delete;

    bool Create();
    void Show();
    HWND GetHwnd() const noexcept { return m_hwnd; }
    void ResizeToParent();
    void Layout();
    void NotifyWindowMoved();

    // Programmatic entry points used by the main window / settings page.
    void OpenAllAccounts();
    void OpenAccount(int64_t accountId);
    void ApplyUrlToAll(const std::wstring& url);
    void ReloadAll();
    void FillAll();
    void BroadcastBet(const std::string& action);

private:
    static LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam);
    LRESULT HandleMessage(UINT msg, WPARAM wParam, LPARAM lParam);

    void EnsureEnvironment();
    void CreateUiControllers();
    void CreateUiController(bool topBar);
    void OnUiControllerReady(bool topBar, ICoreWebView2Controller* controller, ICoreWebView2* webView);
    void LoadUiHtml(ICoreWebView2* webView, bool topBar);
    void HookUiMessages(ICoreWebView2* webView, bool topBar);

    // In-app agent: a right-hand dock whose WebView2 talks to AgentHost, which
    // in turn exposes eval/CDP/screenshot and hands app commands back here.
    void CreateAgentController();
    void OnAgentControllerReady(ICoreWebView2Controller* controller, ICoreWebView2* webView);
    void HookAgentMessages(ICoreWebView2* webView);
    void HandleAgentMessage(const std::string& json);
    void SendAgentResult(const std::string& id, bool ok, const std::string& json);
    std::string HandleAgentCommand(const std::string& cmd, const std::string& argsJson);
    void ToggleAgentPanel();
    void RunAgentSelfTest();
    void VpsTick();
    void VpsResult(bool ok, const std::string& detail);
    std::string BuildVpsJson();

    void LoadAccounts();
    void SavePanelSession();
    void RestorePanelSession();
    void SaveAccount(const SportlyAccount& account, std::function<void(bool, int64_t)> onDone = nullptr);
    void DeleteAccount(int64_t id);
    void DeleteAccountProfiles(int64_t id, std::vector<std::wstring> profiles);
    void CleanupDeletedAccountProfiles();
    std::vector<int64_t> m_deletingAccounts;
    bool FindAccount(int64_t id, SportlyAccount& out) const;

    void CreatePanel(const SportlyAccount& account, const std::wstring& url, std::function<void(bool)> onDone = nullptr);
    void ClosePanel(int64_t panelId);
    void MovePanel(int64_t panelId, int direction);
    void ReorderPanel(int64_t panelId, int64_t beforePanelId);
    void DestroyPanelCallback(SportlyPanel* panel);
    SportlyPanel* FindPanel(int64_t panelId);
    const SportlyPanel* FindPanel(int64_t panelId) const;
    bool HasPanelForAccount(int64_t accountId) const;

    void HookPanel(SportlyPanel* panel);
    void InjectBridge(ICoreWebView2* webView);
    void NavigatePanel(SportlyPanel* panel, const std::wstring& url);

    void HandleUiMessage(bool topBar, const std::string& json);
    void HandlePanelMessage(SportlyPanel* panel, const std::string& json);
    void HandleCommand(const std::string& cmd, const std::string& json, bool fromTopBar);
    void SendUiState();
    void SendToUi(const std::string& json);
    void SendToPanel(SportlyPanel* panel, const std::string& json);

    void OnPanelNavigationCompleted(SportlyPanel* panel);
    void MaybeAutoLogin(SportlyPanel* panel);
    void FillLogin(SportlyPanel* panel);
    void ApplyRulesToPanel(SportlyPanel* panel);
    // Tell the panel's page what WebView2 zoom it is being rendered at, so the
    // injected extension HUD can counter-scale and stay readable.
    void PushZoomToPanel(SportlyPanel* panel);
    void SyncScroll(SportlyPanel* source, double y);

    std::string BuildStateJson();
    std::string BuildAccountsJson();
    std::string BuildPanelsJson();
    std::string BuildSettingsJson();
    void AddLog(const std::wstring& line);
    void UpdatePanelBounds();

    HWND m_parent{nullptr};
    HWND m_hwnd{nullptr};
    std::shared_ptr<SqliteStore> m_store;
    std::wstring m_dataRoot;

    wil::com_ptr<ICoreWebView2Environment> m_environment;
    bool m_envCreating{false};
    bool m_envReady{false};

    wil::com_ptr<ICoreWebView2Controller> m_topController;
    wil::com_ptr<ICoreWebView2> m_topWebView;

    wil::com_ptr<ICoreWebView2Controller> m_sideController;
    wil::com_ptr<ICoreWebView2> m_sideWebView;

    wil::com_ptr<ICoreWebView2Controller> m_agentController;
    wil::com_ptr<ICoreWebView2> m_agentWebView;
    AgentHost m_agentHost;
    AgentPairServer m_pairServer;
    bool m_agentVisible{false};
    int64_t m_nextAdhocPanel{-1};

    std::vector<SportlyAccount> m_accounts;
    std::vector<std::unique_ptr<SportlyPanel>> m_panels;
    SportlySettings m_settings;

    std::vector<std::wstring> m_log;
    int64_t m_focusId{0};
    int64_t m_nextPanelId{1};
    std::vector<int64_t> m_pendingLogin;
    std::vector<int64_t> m_pendingOpenAccounts;
    std::unordered_set<int64_t> m_pendingManualLoginAccounts;
    std::unordered_map<int64_t, ULONGLONG> m_betSentAt;
    bool m_visible{false};
    bool m_vpsRunning{false};
    bool m_vpsAuto{false};
    bool m_vpsPending{false};
    bool m_vpsDisconnected{false};
    int64_t m_vpsRunId{0};
    int m_vpsSequence{0};
    int m_vpsMinutes{60};
    ULONGLONG m_vpsStarted{0};
    ULONGLONG m_vpsPendingAt{0};
    // Widths are user-resizable with the drag handles on the sidebar's right edge
    // and the agent dock's left edge. Persisted; Layout() clamps them.
    int m_sideWidth{kSidebarWidth};
    int m_agentWidth{kAgentWidth};
    bool m_pendingOpenAll{false};
    bool m_sessionRestored{false};
    size_t m_restoringPanels{0};

    static constexpr UINT_PTR kLoginTimer = 1;
    static constexpr UINT_PTR kSelfTestTimer = 3;
    static constexpr UINT_PTR kVpsTimer = 4;

    static constexpr int kTopBarHeight = 96;
    static constexpr int kSidebarWidth = 344;
    static constexpr int kAgentWidth = 380;
};

} // namespace Feather
