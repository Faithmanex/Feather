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

struct PendingBetanoFind {
    bool active{false};
    std::wstring home;
    std::wstring away;
    std::wstring match;
    ULONGLONG expiresAt{0};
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
    double savedGridZoom{1.0};
    bool hasSavedGridZoom{false};
    bool canGoBack{false};
    bool canGoForward{false};
    // WebView2 resets the document zoom to 1.0 on every navigation and reports
    // it through ZoomFactorChanged, which used to clobber the user's zoom
    // before NavigationCompleted could re-apply it. Track the navigation window
    // so that reset is recognised and ignored.
    bool zoomNavigating{false};
    ULONGLONG zoomNavAt{0};
    PendingBetanoFind pendingBetanoFind;
    wil::com_ptr<ICoreWebView2Controller> controller;
    wil::com_ptr<ICoreWebView2> webView;
    EventRegistrationToken tokenMessage{};
    EventRegistrationToken tokenNavCompleted{};
    EventRegistrationToken tokenNavStarting{};
    EventRegistrationToken tokenSourceChanged{};
    EventRegistrationToken tokenTitleChanged{};
    EventRegistrationToken tokenZoomChanged{};
    EventRegistrationToken tokenHistoryChanged{};
    EventRegistrationToken tokenAccel{};
    EventRegistrationToken tokenGotFocus{};
};

struct SportlySettings {
    bool syncScroll{false};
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
    bool autoZoomOnExpand{true};
    int gridCols{0};
    double defaultZoom{1.0};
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

    void CreatePanel(const SportlyAccount& account, const std::wstring& url, double initialZoom = 0.0, std::function<void(bool)> onDone = nullptr, const PendingBetanoFind* betanoFind = nullptr);
    void OpenBetanoForFixture(const std::wstring& home, const std::wstring& away, const std::wstring& match);
    void PushPendingBetanoFind(SportlyPanel* panel);
    void ClosePanel(int64_t panelId);
    void MovePanel(int64_t panelId, int direction);
    void ReorderPanel(int64_t panelId, int64_t beforePanelId);
    void ExpandPanel(int64_t panelId);
    void RestoreGrid();
    void ToggleExpandPanel(int64_t panelId);
    void ToggleSidebar();
    void SetPanelZoom(SportlyPanel* panel, double zoom);
    void FocusPanelByIndex(size_t index);
    void CyclePanel(int delta);
    void HookUiAccelerators(ICoreWebView2Controller* controller, bool isUiDeck);
    bool HandleAccelerator(UINT key, bool isUiDeck);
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
    void PushPanelModeToPanel(SportlyPanel* panel);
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


    std::vector<SportlyAccount> m_accounts;
    std::vector<std::unique_ptr<SportlyPanel>> m_panels;
    SportlySettings m_settings;

    std::vector<std::wstring> m_log;
    int64_t m_focusId{0};
    int64_t m_expandedPanelId{0};
    bool m_sideCollapsed{false};
    RECT m_focusBorderRect{};
    int64_t m_nextPanelId{1};
    std::vector<int64_t> m_pendingLogin;
    std::vector<int64_t> m_pendingOpenAccounts;
    std::unordered_set<int64_t> m_pendingManualLoginAccounts;
    std::unordered_map<int64_t, ULONGLONG> m_betSentAt;
    std::string m_sportyAuxPayload;
    std::string m_footballAuxPayload;
    double m_sportyAuxUpdatedAt{0.0};
    double m_footballAuxUpdatedAt{0.0};
    bool m_visible{false};
    bool m_vpsRunning{false};
    bool m_vpsAuto{false};
    bool m_vpsPending{false};
    bool m_vpsDisconnected{false};
    bool m_vpsDirty{true};
    std::string m_vpsCacheJson;
    std::shared_ptr<bool> m_alive{std::make_shared<bool>(true)};
    int64_t m_vpsRunId{0};
    int m_vpsSequence{0};
    int m_vpsMinutes{60};
    ULONGLONG m_vpsStarted{0};
    ULONGLONG m_vpsPendingAt{0};
    // The sidebar width is user-resizable and persisted.
    int m_sideWidth{kSidebarWidth};
    bool m_pendingOpenAll{false};
    bool m_sessionRestored{false};
    size_t m_restoringPanels{0};

    static constexpr UINT_PTR kLoginTimer = 1;
    static constexpr UINT_PTR kVpsTimer = 4;

    static constexpr int kTopBarHeight = 82;
    static constexpr int kSidebarWidth = 296;
    static constexpr int kCellGap = 2;
};

} // namespace Feather
