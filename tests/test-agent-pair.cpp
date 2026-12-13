#include <winsock2.h>
#include <ws2tcpip.h>
#include "Agent/AgentPairServer.h"
#include <future>
#include <iostream>

using Feather::AgentPairServer;
AgentPairServer* server = nullptr;

LRESULT CALLBACK WindowProc(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
    if (msg == AgentPairServer::kRequestMessage) {
        server->DeliverRequest(l, [](const std::string& id, const std::string& path, const std::string&) {
            server->Complete(id, path == "state" ? "{\"ok\":true,\"panels\":[]}" :
                path == "action" ? "{\"ok\":true,\"result\":{\"ok\":true}}" :
                "{\"error\":\"unexpected\"}");
        });
        return 0;
    }
    return DefWindowProcW(hwnd, msg, w, l);
}

std::string Send(const std::string& token, bool action = false) {
    SOCKET socketHandle = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    sockaddr_in address{};
    address.sin_family = AF_INET;
    address.sin_port = htons(8788);
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (connect(socketHandle, reinterpret_cast<sockaddr*>(&address), sizeof(address))) return "connect failed";
    const std::string body = action ? "{\"name\":\"survey_panels\",\"args\":{}}" : "";
    const std::string request = std::string(action ? "POST /v1/action" : "GET /v1/state") +
        " HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer " + token +
        "\r\nContent-Length: " + std::to_string(body.size()) + "\r\nConnection: close\r\n\r\n" + body;
    send(socketHandle, request.data(), static_cast<int>(request.size()), 0);
    std::string result;
    char chunk[2048];
    int n = 0;
    while ((n = recv(socketHandle, chunk, sizeof(chunk), 0)) > 0) result.append(chunk, n);
    closesocket(socketHandle);
    return result;
}

int main() {
    WNDCLASSW wc{};
    wc.lpfnWndProc = WindowProc;
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpszClassName = L"FeatherAgentPairTest";
    RegisterClassW(&wc);
    HWND hwnd = CreateWindowExW(0, wc.lpszClassName, L"", 0, 0, 0, 0, 0,
                                 HWND_MESSAGE, nullptr, wc.hInstance, nullptr);
    AgentPairServer instance;
    server = &instance;
    if (!instance.Start(hwnd)) { std::cerr << "pair server did not bind\n"; return 1; }
    const std::string token = instance.Token();
    std::promise<std::string> response;
    auto future = response.get_future();
    std::thread client([&] { response.set_value(Send(token)); });
    while (future.wait_for(std::chrono::milliseconds(10)) != std::future_status::ready) {
        MSG msg{};
        while (PeekMessageW(&msg, hwnd, 0, 0, PM_REMOVE)) DispatchMessageW(&msg);
    }
    client.join();
    const std::string allowed = future.get();
    std::promise<std::string> actionResponse;
    auto actionFuture = actionResponse.get_future();
    std::thread actionClient([&] { actionResponse.set_value(Send(token, true)); });
    while (actionFuture.wait_for(std::chrono::milliseconds(10)) != std::future_status::ready) {
        MSG msg{};
        while (PeekMessageW(&msg, hwnd, 0, 0, PM_REMOVE)) DispatchMessageW(&msg);
    }
    actionClient.join();
    const std::string acted = actionFuture.get();
    const std::string denied = Send("wrong-token");
    instance.Stop();
    DestroyWindow(hwnd);
    if (allowed.find("200 OK") == std::string::npos ||
        allowed.find("\"panels\":[]") == std::string::npos ||
        acted.find("\"result\":{\"ok\":true}") == std::string::npos ||
        denied.find("401 Unauthorized") == std::string::npos) {
        std::cerr << "pair API response mismatch\n";
        return 1;
    }
    std::cout << "Agent pairing loopback and token checks passed.\n";
}
