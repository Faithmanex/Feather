#pragma once

#include <string>
#include <string_view>
#include <vector>
#include <unordered_map>
#include <mutex>
#include "sqlite3.h"

namespace Feather {

struct DbResult {
    bool success{false};
    int64_t rowsAffected{0};
    int64_t lastInsertRowId{0};
    std::string jsonResult; // Array of row objects formatted as JSON
    std::string errorMessage;
};

class SqliteStore {
public:
    SqliteStore();
    ~SqliteStore();

    SqliteStore(const SqliteStore&) = delete;
    SqliteStore& operator=(const SqliteStore&) = delete;

    bool Open(const std::wstring& dbPath);
    void Close();

    std::string GetConfig(const std::string& key, const std::string& defaultValue = "");
    bool SetConfig(const std::string& key, const std::string& value);

    DbResult Execute(std::string_view sql, const std::vector<std::string>& params);
    DbResult Query(std::string_view sql, const std::vector<std::string>& params);

private:
    sqlite3_stmt* GetOrCreateStatement(std::string_view sql);
    void BindParameters(sqlite3_stmt* stmt, const std::vector<std::string>& params);

    sqlite3* m_db{nullptr};
    std::mutex m_mutex;
    std::unordered_map<std::string, sqlite3_stmt*> m_statementCache;
};

} // namespace Feather
