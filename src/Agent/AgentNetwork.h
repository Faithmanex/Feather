#pragma once

#include <string>

namespace Feather {
// A provider key is stored in the current Windows user's Credential Manager.
bool SaveAgentKey(const std::string& provider, const std::string& key);
bool HasAgentKey(const std::string& provider);
// Makes one HTTPS request to a fixed provider endpoint. Returns JSON for the
// agent panel; errors contain no credential or request body.
std::string AgentProviderRequest(const std::string& provider, const std::string& model,
                                 const std::string& body);
}
