#include <winsock2.h>
#include <ws2tcpip.h>
#include "Agent/AgentPairServer.h"
#include <bcrypt.h>
#include <wincred.h>
#include <algorithm>
#include <chrono>
#include <future>
#include <vector>

namespace Feather {
namespace {
constexpr wchar_t kCredential[] = L"Feather.Agent.PairToken";
constexpr unsigned short kPort = 8788;
struct UiRequest { std::string id, path, body; };
std::string Error(const std::string& message) { return "{\"error\":\"" + message + "\"}"; }
bool EqualSecret(const std::string& a, const std::string& b) {
    unsigned char diff = static_cast<unsigned char>(a.size() ^ b.size());
    const size_t count = std::max(a.size(), b.size());
    for (size_t i = 0; i < count; ++i) {
        const unsigned char x = i < a.size() ? static_cast<unsigned char>(a[i]) : 0;
        const unsigned char y = i < b.size() ? static_cast<unsigned char>(b[i]) : 0;
        diff |= x ^ y;
    }
    return diff == 0;
}
bool ReadRequest(SOCKET socket, std::string& headers, std::string& body) {
    std::string incoming;
    char chunk[4096];
    while (incoming.find("\r\n\r\n") == std::string::npos && incoming.size() < 65536) {
        int n = recv(socket, chunk, sizeof(chunk), 0);
        if (n <= 0) return false;
        incoming.append(chunk, n);
    }
    const size_t end = incoming.find("\r\n\r\n");
    if (end == std::string::npos) return false;
    headers = incoming.substr(0, end);
    body = incoming.substr(end + 4);
    size_t length = 0;
    const std::string marker = "Content-Length:";
    // HTTP header names are case insensitive.
    std::string lower = headers;
    std::transform(lower.begin(), lower.end(), lower.begin(), [](unsigned char c) { return static_cast<char>(tolower(c)); });
    const size_t at = lower.find("content-length:");
    if (at != std::string::npos) {
        try { length = std::stoul(headers.substr(at + marker.size())); }
        catch (...) { return false; }
    }
    if (length > 65536) return false;
    while (body.size() < length) {
        int n = recv(socket, chunk, static_cast<int>(std::min(sizeof(chunk), length - body.size())), 0);
        if (n <= 0) return false;
        body.append(chunk, n);
    }
    body.resize(length);
    return true;
}
void Reply(SOCKET socket, int status, const std::string& body) {
    const std::string reason = status == 200 ? "OK" : status == 401 ? "Unauthorized" : "Bad Request";
    const std::string header = "HTTP/1.1 " + std::to_string(status) + " " + reason +
        "\r\nContent-Type: application/json; charset=utf-8\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: " +
        std::to_string(body.size()) + "\r\n\r\n";
    auto sendAll = [socket](const std::string& text) {
        size_t sent = 0;
        while (sent < text.size()) {
            const int n = send(socket, text.data() + sent, static_cast<int>(text.size() - sent), 0);
            if (n <= 0) break;
            sent += static_cast<size_t>(n);
        }
    };
    sendAll(header);
    sendAll(body);
}
}

AgentPairServer::~AgentPairServer() { Stop(); }

std::string AgentPairServer::Token() {
    PCREDENTIALW credential = nullptr;
    if (CredReadW(kCredential, CRED_TYPE_GENERIC, 0, &credential)) {
        std::string token(reinterpret_cast<const char*>(credential->CredentialBlob), credential->CredentialBlobSize);
        CredFree(credential);
        if (!token.empty()) return token;
    }
    unsigned char bytes[32]{};
    if (BCryptGenRandom(nullptr, bytes, sizeof(bytes), BCRYPT_USE_SYSTEM_PREFERRED_RNG) != 0) return {};
    const char* hex = "0123456789abcdef";
    std::string token;
    for (unsigned char byte : bytes) { token += hex[byte >> 4]; token += hex[byte & 15]; }
    CREDENTIALW saved{};
    saved.Type = CRED_TYPE_GENERIC;
    saved.TargetName = const_cast<LPWSTR>(kCredential);
    saved.CredentialBlobSize = static_cast<DWORD>(token.size());
    saved.CredentialBlob = reinterpret_cast<LPBYTE>(token.data());
    saved.Persist = CRED_PERSIST_LOCAL_MACHINE;
    saved.UserName = const_cast<LPWSTR>(L"Feather");
    return CredWriteW(&saved, 0) ? token : std::string{};
}

bool AgentPairServer::Start(HWND window) {
    if (m_running) return true;
    if (!window || Token().empty()) return false;
    m_window = window;
    m_stop = false;
    // Wait until the worker has bound the port before reporting enabled.
    auto ready = std::make_shared<std::promise<bool>>();
    auto future = ready->get_future();
    m_thread = std::thread([this, ready] {
        WSADATA data{};
        if (WSAStartup(MAKEWORD(2, 2), &data) != 0) { ready->set_value(false); return; }
        SOCKET listener = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
        if (listener == INVALID_SOCKET) { WSACleanup(); ready->set_value(false); return; }
        sockaddr_in address{};
        address.sin_family = AF_INET;
        address.sin_port = htons(kPort);
        address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
        if (bind(listener, reinterpret_cast<sockaddr*>(&address), sizeof(address)) != 0 ||
            listen(listener, 4) != 0) {
            closesocket(listener); WSACleanup(); ready->set_value(false); return;
        }
        m_running = true;
        ready->set_value(true);
        while (!m_stop) {
            fd_set readSet;
            FD_ZERO(&readSet); FD_SET(listener, &readSet);
            timeval timeout{0, 250000};
            if (select(0, &readSet, nullptr, nullptr, &timeout) <= 0) continue;
            SOCKET client = accept(listener, nullptr, nullptr);
            if (client == INVALID_SOCKET) continue;
            DWORD waitMs = 5000;
            setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&waitMs), sizeof(waitMs));
            std::string headers, body;
            if (!ReadRequest(client, headers, body)) { Reply(client, 400, Error("Invalid request")); closesocket(client); continue; }
            const size_t firstEnd = headers.find("\r\n");
            const std::string line = headers.substr(0, firstEnd);
            const bool state = line == "GET /v1/state HTTP/1.1";
            const bool tools = line == "GET /v1/tools HTTP/1.1";
            const bool action = line == "POST /v1/action HTTP/1.1";
            std::string auth = "Authorization: Bearer " + Token();
            // Exact header comparison avoids accepting an attacker-controlled suffix.
            bool authorized = false;
            size_t start = firstEnd == std::string::npos ? headers.size() : firstEnd + 2;
            while (start < headers.size()) {
                const size_t next = headers.find("\r\n", start);
                const std::string headerLine = headers.substr(start, next == std::string::npos ? next : next - start);
                if (headerLine.size() >= 15 && _strnicmp(headerLine.c_str(), "Authorization:", 14) == 0)
                    authorized = EqualSecret(headerLine.substr(15), auth.substr(15));
                if (next == std::string::npos) break;
                start = next + 2;
            }
            if (!authorized) Reply(client, 401, Error("Invalid pairing token"));
            else if (!state && !tools && !action) Reply(client, 400, Error("Unknown route"));
            else Reply(client, 200, DispatchAndWait(state ? "state" : tools ? "tools" : "action", body));
            closesocket(client);
        }
        closesocket(listener);
        WSACleanup();
        m_running = false;
    });
    const bool ok = future.get();
    if (!ok && m_thread.joinable()) m_thread.join();
    return ok;
}

void AgentPairServer::Stop() {
    m_stop = true;
    {
        std::lock_guard guard(m_pendingMutex);
        for (auto& [id, pending] : m_pending) pending->changed.notify_one();
    }
    if (m_thread.joinable()) m_thread.join();
    m_running = false;
}

std::string AgentPairServer::DispatchAndWait(const std::string& path, const std::string& body) {
    auto pending = std::make_shared<Pending>();
    const std::string id = std::to_string(++m_nextId);
    {
        std::lock_guard guard(m_pendingMutex);
        m_pending[id] = pending;
    }
    auto request = new UiRequest{id, path, body};
    if (!PostMessageW(m_window, kRequestMessage, 0, reinterpret_cast<LPARAM>(request))) {
        delete request;
        std::lock_guard guard(m_pendingMutex);
        m_pending.erase(id);
        return Error("Feather is unavailable");
    }
    std::unique_lock lock(pending->mutex);
    pending->changed.wait_for(lock, std::chrono::seconds(90), [&] { return pending->complete || m_stop; });
    const std::string result = pending->complete ? pending->response : Error("Agent did not respond");
    lock.unlock();
    std::lock_guard guard(m_pendingMutex);
    m_pending.erase(id);
    return result;
}

void AgentPairServer::DeliverRequest(LPARAM payload, const Dispatch& dispatch) {
    std::unique_ptr<UiRequest> request(reinterpret_cast<UiRequest*>(payload));
    if (request && dispatch) dispatch(request->id, request->path, request->body);
}

void AgentPairServer::Complete(const std::string& id, const std::string& json) {
    std::shared_ptr<Pending> pending;
    {
        std::lock_guard guard(m_pendingMutex);
        auto it = m_pending.find(id);
        if (it == m_pending.end()) return;
        pending = it->second;
    }
    {
        std::lock_guard guard(pending->mutex);
        pending->response = json.empty() ? "{}" : json;
        pending->complete = true;
    }
    pending->changed.notify_one();
}
}
