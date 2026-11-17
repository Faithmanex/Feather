#pragma once

#include <string>
#include <vector>
#include <unordered_set>
#include <memory>

namespace Feather {

struct ExtensionManifest {
    int manifestVersion{1};
    std::string id;
    std::string name;
    std::string world{"ISOLATED"};
    std::string runAt{"document_start"};
    bool blockVisuals{true};
    std::string blockDomainsFile;
    std::vector<std::string> scripts;
    std::vector<std::string> permissions;
};

class ExtensionLoader {
public:
    ExtensionLoader();
    ~ExtensionLoader();

    bool LoadFromDirectory(const std::wstring& directoryPath);
    static std::wstring ResolveSportlyExtension(const std::wstring& customHint = L"");
    static std::wstring GetSportlyRoot();
    static bool IsMV3Extension(const std::wstring& directoryPath);

    const ExtensionManifest& GetManifest() const noexcept { return m_manifest; }
    const std::string& GetSessionSecret() const noexcept { return m_sessionSecret; }
    const std::wstring& GetBundledScript() const noexcept { return m_bundledScript; }
    const std::unordered_set<std::wstring>& GetBlockedDomains() const noexcept { return m_blockedDomains; }

    static std::string GenerateCryptographicNonce();

private:
    ExtensionManifest m_manifest;
    std::string m_sessionSecret;
    std::wstring m_bundledScript;
    std::unordered_set<std::wstring> m_blockedDomains;
};

} // namespace Feather
