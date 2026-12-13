#pragma once

#include <windows.h>
#include <atomic>
#include <condition_variable>
#include <functional>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <thread>

namespace Feather {
// Loopback-only HTTP API for an agent running on the same VPS. Requests are
// handed to the Agent panel, so they use its action and approval logic.
class AgentPairServer {
public:
    static constexpr UINT kRequestMessage = WM_APP + 44;
    using Dispatch = std::function<void(const std::string&, const std::string&, const std::string&)>;
    ~AgentPairServer();
    bool Start(HWND window);
    void Stop();
    bool Running() const { return m_running; }
    std::string Token();
    void DeliverRequest(LPARAM payload, const Dispatch& dispatch);
    void Complete(const std::string& id, const std::string& json);

private:
    struct Pending {
        std::mutex mutex;
        std::condition_variable changed;
        bool complete{false};
        std::string response;
    };
    std::string DispatchAndWait(const std::string& path, const std::string& body);

    HWND m_window{nullptr};
    std::thread m_thread;
    std::atomic<bool> m_running{false};
    std::atomic<bool> m_stop{false};
    std::mutex m_pendingMutex;
    std::map<std::string, std::shared_ptr<Pending>> m_pending;
    unsigned long long m_nextId{0};
};
}
