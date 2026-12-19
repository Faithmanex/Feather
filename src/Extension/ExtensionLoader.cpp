#include "Extension/ExtensionLoader.h"
#include "Extension/JsSdkTemplate.h"
#include "simdjson.h"
#include <windows.h>
#include <bcrypt.h>
#include <fstream>
#include <sstream>
#include <iomanip>

namespace Feather {
namespace {
std::wstring Utf8ToWideLocal(const std::string& s) {
    if (s.empty()) return {};
    int len = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), nullptr, 0);
    if (len <= 0) return {};
    std::wstring out(static_cast<size_t>(len), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.c_str(), static_cast<int>(s.size()), out.data(), len);
    return out;
}

bool IsSafeRelativePath(const std::string& rel) {
    if (rel.empty()) return false;
    if (rel[0] == '/' || rel[0] == '\\') return false;
    if (rel.find(':') != std::string::npos) return false;
    size_t start = 0;
    while (start <= rel.size()) {
        size_t sep = rel.find_first_of("/\\", start);
        size_t len = (sep == std::string::npos) ? rel.size() - start : sep - start;
        if (rel.compare(start, len, "..") == 0) return false;
        if (sep == std::string::npos) break;
        start = sep + 1;
    }
    return true;
}

std::wstring ReadUtf8FileAsWide(const std::wstring& path) {
    std::ifstream file(path.c_str(), std::ios::binary);
    if (!file.is_open()) return {};
    std::string bytes((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
    return Utf8ToWideLocal(bytes);
}
} // namespace

ExtensionLoader::ExtensionLoader() = default;
ExtensionLoader::~ExtensionLoader() = default;

std::string ExtensionLoader::GenerateCryptographicNonce() {
    BYTE randomBytes[32]; // 256 bits
    NTSTATUS status = BCryptGenRandom(
        nullptr,
        randomBytes,
        sizeof(randomBytes),
        BCRYPT_USE_SYSTEM_PREFERRED_RNG
    );

    if (!BCRYPT_SUCCESS(status)) {
        // Fallback to high-res timestamp if RNG fails (extremely unlikely)
        LARGE_INTEGER qpc;
        QueryPerformanceCounter(&qpc);
        memcpy(randomBytes, &qpc.QuadPart, sizeof(qpc.QuadPart));
    }

    std::ostringstream ss;
    for (BYTE b : randomBytes) {
        ss << std::hex << std::setw(2) << std::setfill('0') << static_cast<int>(b);
    }
    return ss.str();
}

std::wstring ExtensionLoader::GetSportlyRoot() {
    wchar_t executablePath[MAX_PATH]{};
    if (GetModuleFileNameW(nullptr, executablePath, MAX_PATH)) {
        std::wstring directory(executablePath);
        const auto separator = directory.find_last_of(L"\\/");
        if (separator != std::wstring::npos) {
            directory.resize(separator);
            const auto hasBundledExtensions = [](const std::wstring& base) {
                return GetFileAttributesW((base + L"\\football-goal-alert\\manifest.json").c_str()) != INVALID_FILE_ATTRIBUTES &&
                       GetFileAttributesW((base + L"\\sportybet-fast-bet\\manifest.json").c_str()) != INVALID_FILE_ATTRIBUTES;
            };
            const std::wstring alongside = directory + L"\\extensions\\sportly";
            if (hasBundledExtensions(alongside)) return alongside;
            const auto parentSeparator = directory.find_last_of(L"\\/");
            if (parentSeparator != std::wstring::npos) {
                const std::wstring inSourceTree = directory.substr(0, parentSeparator) + L"\\extensions\\sportly";
                if (hasBundledExtensions(inSourceTree)) return inSourceTree;
            }
        }
    }

    wchar_t userProfile[MAX_PATH]{};
    GetEnvironmentVariableW(L"USERPROFILE", userProfile, MAX_PATH);
    std::wstring defaultDesktop = std::wstring(userProfile) + L"\\Desktop\\Sportly";

    if (GetFileAttributesW(defaultDesktop.c_str()) != INVALID_FILE_ATTRIBUTES) {
        return defaultDesktop;
    }

    const wchar_t* fallback = L"C:\\Users\\DELL XPS 9360\\Desktop\\Sportly";
    if (GetFileAttributesW(fallback) != INVALID_FILE_ATTRIBUTES) {
        return fallback;
    }

    return L"";
}

bool ExtensionLoader::IsMV3Extension(const std::wstring& directoryPath) {
    std::wstring manifestPath = directoryPath + L"\\manifest.json";
    if (GetFileAttributesW(manifestPath.c_str()) == INVALID_FILE_ATTRIBUTES) {
        return false;
    }

    std::ifstream file(manifestPath.c_str(), std::ios::binary);
    if (!file.is_open()) return false;
    std::string content((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
    file.close();

    try {
        simdjson::ondemand::parser parser;
        simdjson::padded_string padded(content);
        simdjson::ondemand::document doc;
        if (parser.iterate(padded).get(doc)) return false;

        int64_t v = 0;
        if (!doc["manifest_version"].get_int64().get(v) && v >= 3) {
            return true;
        }

        simdjson::ondemand::object obj;
        if (!doc["background"].get_object().get(obj)) {
            return true;
        }
    } catch (...) {}

    return false;
}

std::wstring ExtensionLoader::ResolveSportlyExtension(const std::wstring& customHint) {
    if (!customHint.empty()) {
        std::wstring hintManifest = customHint + L"\\manifest.json";
        if (GetFileAttributesW(hintManifest.c_str()) != INVALID_FILE_ATTRIBUTES) {
            return customHint;
        }
    }

    std::wstring root = GetSportlyRoot();
    if (root.empty()) return L"";

    // Single source of truth: the extension folders in the Sportly repo.
    // dist\*\unpacked is a build artifact and must never shadow them, or the
    // browser runs a stale copy (that is how a 45-minute session cache shipped).
    const std::vector<std::wstring> candidates = {
        root + L"\\sportybet-fast-bet",
        root + L"\\football-goal-alert",
        root + L"\\football-basic"
    };

    for (const auto& path : candidates) {
        std::wstring manifest = path + L"\\manifest.json";
        if (GetFileAttributesW(manifest.c_str()) != INVALID_FILE_ATTRIBUTES) {
            return path;
        }
    }

    return L"";
}

bool ExtensionLoader::LoadFromDirectory(const std::wstring& directoryPath) {
    std::wstring manifestPath = directoryPath + L"\\manifest.json";

    std::ifstream file(manifestPath.c_str(), std::ios::binary);
    if (!file.is_open()) return false;

    std::string jsonContent((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
    file.close();

    simdjson::ondemand::parser parser;
    simdjson::padded_string padded(jsonContent);
    simdjson::ondemand::document doc;
    auto err = parser.iterate(padded).get(doc);
    if (err) return false;

    // Parse manifest fields
    try {
        int64_t v = 1;
        if (!doc["manifest_version"].get_int64().get(v)) {
            m_manifest.manifestVersion = static_cast<int>(v);
        }

        std::string_view strView;
        if (!doc["id"].get_string().get(strView)) m_manifest.id = strView;
        if (!doc["name"].get_string().get(strView)) m_manifest.name = strView;
        if (!doc["world"].get_string().get(strView)) m_manifest.world = strView;
        if (!doc["run_at"].get_string().get(strView)) m_manifest.runAt = strView;

        bool bVal = true;
        if (!doc["block_visuals"].get_bool().get(bVal)) m_manifest.blockVisuals = bVal;

        if (!doc["block_domains"].get_string().get(strView)) m_manifest.blockDomainsFile = strView;

        simdjson::ondemand::array scriptsArr;
        if (!doc["scripts"].get_array().get(scriptsArr)) {
            for (auto scriptVal : scriptsArr) {
                if (!scriptVal.get_string().get(strView)) {
                    m_manifest.scripts.emplace_back(strView);
                }
            }
        }

        simdjson::ondemand::array permsArr;
        if (!doc["permissions"].get_array().get(permsArr)) {
            for (auto permVal : permsArr) {
                if (!permVal.get_string().get(strView)) {
                    m_manifest.permissions.emplace_back(strView);
                }
            }
        }
    } catch (...) {
        return false;
    }

    // Load blocklist if specified
    if (!m_manifest.blockDomainsFile.empty() && IsSafeRelativePath(m_manifest.blockDomainsFile)) {
        std::wstring blocklistPath = directoryPath + L"\\" + Utf8ToWideLocal(m_manifest.blockDomainsFile);
        std::wstring blContent = ReadUtf8FileAsWide(blocklistPath);
        std::wistringstream blStream(blContent);
        std::wstring domain;
        while (std::getline(blStream, domain)) {
            size_t first = domain.find_first_not_of(L" \t\r\n");
            if (first == std::wstring::npos) continue;
            size_t last = domain.find_last_not_of(L" \t\r\n");
            std::wstring clean = domain.substr(first, (last - first + 1));
            if (!clean.empty() && clean[0] != L'#') {
                m_blockedDomains.insert(clean);
            }
        }
    }

    // Generate cryptographic session secret
    m_sessionSecret = GenerateCryptographicNonce();

    // Read and merge user scripts
    std::wstring combinedScripts;
    for (const auto& relScript : m_manifest.scripts) {
        if (!IsSafeRelativePath(relScript)) continue;
        std::wstring scriptPath = directoryPath + L"\\" + Utf8ToWideLocal(relScript);
        std::wstring content = ReadUtf8FileAsWide(scriptPath);
        if (!content.empty()) {
            combinedScripts += content;
            combinedScripts += L"\n";
        }
    }

    // Embed into IIFE closure
    std::wstring secretW(m_sessionSecret.begin(), m_sessionSecret.end());
    std::wstring templateStr(kJsSdkTemplate);

    // Replace %1$s with secret
    size_t pos1 = templateStr.find(L"%1$s");
    if (pos1 != std::wstring::npos) {
        templateStr.replace(pos1, 4, secretW);
    }

    // Replace %2$s with combined scripts
    size_t pos2 = templateStr.find(L"%2$s");
    if (pos2 != std::wstring::npos) {
        templateStr.replace(pos2, 4, combinedScripts);
    }

    m_bundledScript = std::move(templateStr);
    return true;
}

} // namespace Feather
