#include "Agent/AgentNetwork.h"

#include <windows.h>
#include <wincred.h>
#include <winhttp.h>
#include <string>
#include <vector>
#include <cctype>

namespace Feather {
namespace {
std::wstring Wide(const std::string& s) {
    int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
    std::wstring out(static_cast<size_t>(n), L'\0');
    if (n) MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), n);
    return out;
}
std::string Escape(const std::string& s) {
    std::string out;
    for (unsigned char c : s) {
        if (c == '"' || c == '\\') out += '\\';
        if (c < 0x20) { out += ' '; continue; }
        out += static_cast<char>(c);
    }
    return out;
}
bool Known(const std::string& p) {
    return p == "openai" || p == "deepseek" || p == "gemini" || p == "claude";
}
std::wstring Target(const std::string& p) { return L"Feather.Agent." + Wide(p); }
std::string Key(const std::string& p) {
    if (!Known(p)) return {};
    PCREDENTIALW cred = nullptr;
    std::string key;
    if (CredReadW(Target(p).c_str(), CRED_TYPE_GENERIC, 0, &cred)) {
        key.assign(reinterpret_cast<const char*>(cred->CredentialBlob), cred->CredentialBlobSize);
        CredFree(cred);
    }
    return key;
}
struct HttpHandle {
    HINTERNET h{nullptr};
    explicit HttpHandle(HINTERNET value = nullptr) : h(value) {}
    ~HttpHandle() { if (h) WinHttpCloseHandle(h); }
    operator HINTERNET() const { return h; }
};
}

bool SaveAgentKey(const std::string& provider, const std::string& key) {
    if (!Known(provider)) return false;
    const std::wstring target = Target(provider);
    if (key.empty()) return CredDeleteW(target.c_str(), CRED_TYPE_GENERIC, 0) != 0;
    CREDENTIALW credential{};
    credential.Type = CRED_TYPE_GENERIC;
    credential.TargetName = const_cast<LPWSTR>(target.c_str());
    credential.CredentialBlobSize = static_cast<DWORD>(key.size());
    credential.CredentialBlob = reinterpret_cast<LPBYTE>(const_cast<char*>(key.data()));
    credential.Persist = CRED_PERSIST_LOCAL_MACHINE;
    credential.UserName = const_cast<LPWSTR>(L"Feather");
    return CredWriteW(&credential, 0) != 0;
}

bool HasAgentKey(const std::string& provider) { return !Key(provider).empty(); }

std::string AgentProviderRequest(const std::string& provider, const std::string& model,
                                 const std::string& body) {
    if (!Known(provider) || model.empty() || body.empty() || body.size() > 1024 * 1024 ||
        model.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-") != std::string::npos)
        return "{\"error\":\"Invalid provider request\"}";
    const std::string key = Key(provider);
    if (key.empty()) return "{\"error\":\"Add an API key in Agent settings first\"}";

    std::wstring host, path, headers = L"Content-Type: application/json\r\n";
    if (provider == "openai") {
        host = L"api.openai.com"; path = L"/v1/responses";
        headers += L"Authorization: Bearer " + Wide(key) + L"\r\n";
    } else if (provider == "deepseek") {
        host = L"api.deepseek.com"; path = L"/chat/completions";
        headers += L"Authorization: Bearer " + Wide(key) + L"\r\n";
    } else if (provider == "gemini") {
        host = L"generativelanguage.googleapis.com";
        path = L"/v1beta/models/" + Wide(model) + L":generateContent";
        headers += L"x-goog-api-key: " + Wide(key) + L"\r\n";
    } else {
        host = L"api.anthropic.com"; path = L"/v1/messages";
        headers += L"x-api-key: " + Wide(key) + L"\r\nanthropic-version: 2023-06-01\r\n";
    }
    HttpHandle session(WinHttpOpen(L"Feather/1.0", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                                   WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0));
    if (!session) return "{\"error\":\"Could not open HTTPS session\"}";
    WinHttpSetTimeouts(session, 10000, 10000, 60000, 60000);
    HttpHandle connection(WinHttpConnect(session, host.c_str(), INTERNET_DEFAULT_HTTPS_PORT, 0));
    if (!connection) return "{\"error\":\"Could not connect to AI provider\"}";
    HttpHandle request(WinHttpOpenRequest(connection, L"POST", path.c_str(), nullptr,
                                          WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES,
                                          WINHTTP_FLAG_SECURE));
    if (!request) return "{\"error\":\"Could not create AI request\"}";
    if (!WinHttpSendRequest(request, headers.c_str(), static_cast<DWORD>(-1),
                            const_cast<char*>(body.data()), static_cast<DWORD>(body.size()),
                            static_cast<DWORD>(body.size()), 0) || !WinHttpReceiveResponse(request, nullptr))
        return "{\"error\":\"AI provider could not be reached\"}";
    DWORD status = 0, size = sizeof(status);
    WinHttpQueryHeaders(request, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                        WINHTTP_HEADER_NAME_BY_INDEX, &status, &size, WINHTTP_NO_HEADER_INDEX);
    std::string response;
    for (;;) {
        DWORD available = 0;
        if (!WinHttpQueryDataAvailable(request, &available) || !available) break;
        if (response.size() + available > 4 * 1024 * 1024)
            return "{\"error\":\"AI response was too large\"}";
        std::vector<char> chunk(available);
        DWORD read = 0;
        if (!WinHttpReadData(request, chunk.data(), available, &read)) break;
        response.append(chunk.data(), read);
    }
    return "{\"status\":" + std::to_string(status) + ",\"body\":\"" + Escape(response) + "\"}";
}
}
