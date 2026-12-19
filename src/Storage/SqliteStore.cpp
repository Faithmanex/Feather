#include "Storage/SqliteStore.h"
#include <windows.h>
#include <cmath>
#include <cstdio>
#include <sstream>
#include <iostream>

namespace Feather {
namespace {
void AppendJsonString(std::ostringstream& json, const char* text) {
    json << '"';
    if (text) {
        for (const unsigned char* p = reinterpret_cast<const unsigned char*>(text); *p; ++p) {
            switch (*p) {
                case '"': json << "\\\""; break;
                case '\\': json << "\\\\"; break;
                case '\b': json << "\\b"; break;
                case '\f': json << "\\f"; break;
                case '\n': json << "\\n"; break;
                case '\r': json << "\\r"; break;
                case '\t': json << "\\t"; break;
                default:
                    if (*p < 0x20) {
                        char buf[8];
                        std::snprintf(buf, sizeof(buf), "\\u%04x", *p);
                        json << buf;
                    } else {
                        json << static_cast<char>(*p);
                    }
                    break;
            }
        }
    }
    json << '"';
}
} // namespace

SqliteStore::SqliteStore() = default;

SqliteStore::~SqliteStore() {
    Close();
}

bool SqliteStore::Open(const std::wstring& dbPath) {
    std::lock_guard<std::mutex> lock(m_mutex);
    Close();

    // Convert wstring path to UTF-8
    int utf8Len = WideCharToMultiByte(CP_UTF8, 0, dbPath.c_str(), -1, nullptr, 0, nullptr, nullptr);
    if (utf8Len <= 0) return false;
    std::string utf8Path(utf8Len - 1, '\0');
    WideCharToMultiByte(CP_UTF8, 0, dbPath.c_str(), -1, utf8Path.data(), utf8Len, nullptr, nullptr);

    int rc = sqlite3_open_v2(
        utf8Path.c_str(),
        &m_db,
        SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_NOMUTEX,
        nullptr
    );

    if (rc != SQLITE_OK) {
        if (m_db) {
            sqlite3_close(m_db);
            m_db = nullptr;
        }
        return false;
    }

    // High performance PRAGMAs: WAL mode, synchronous=NORMAL, in-memory temp tables
    sqlite3_busy_timeout(m_db, 5000);
    sqlite3_exec(m_db, "PRAGMA journal_mode = WAL;", nullptr, nullptr, nullptr);
    sqlite3_exec(m_db, "PRAGMA synchronous = NORMAL;", nullptr, nullptr, nullptr);
    sqlite3_exec(m_db, "PRAGMA temp_store = MEMORY;", nullptr, nullptr, nullptr);
    sqlite3_exec(m_db, "PRAGMA cache_size = -64000;", nullptr, nullptr, nullptr); // ~64MB cache

    // Ensure config table exists
    sqlite3_exec(m_db, "CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT);", nullptr, nullptr, nullptr);

    return true;
}

std::string SqliteStore::GetConfig(const std::string& key, const std::string& defaultValue) {
    std::lock_guard<std::mutex> lock(m_mutex);
    if (!m_db) return defaultValue;

    sqlite3_stmt* stmt = nullptr;
    const char* sql = "SELECT value FROM config WHERE key = ? LIMIT 1;";
    if (sqlite3_prepare_v2(m_db, sql, -1, &stmt, nullptr) != SQLITE_OK) {
        return defaultValue;
    }

    sqlite3_bind_text(stmt, 1, key.c_str(), -1, SQLITE_TRANSIENT);
    std::string result = defaultValue;
    if (sqlite3_step(stmt) == SQLITE_ROW) {
        const unsigned char* val = sqlite3_column_text(stmt, 0);
        if (val) {
            result = reinterpret_cast<const char*>(val);
        }
    }
    sqlite3_finalize(stmt);
    return result;
}

bool SqliteStore::SetConfig(const std::string& key, const std::string& value) {
    std::lock_guard<std::mutex> lock(m_mutex);
    if (!m_db) return false;

    sqlite3_stmt* stmt = nullptr;
    const char* sql = "INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value;";
    if (sqlite3_prepare_v2(m_db, sql, -1, &stmt, nullptr) != SQLITE_OK) {
        return false;
    }

    sqlite3_bind_text(stmt, 1, key.c_str(), -1, SQLITE_TRANSIENT);
    sqlite3_bind_text(stmt, 2, value.c_str(), -1, SQLITE_TRANSIENT);

    int rc = sqlite3_step(stmt);
    sqlite3_finalize(stmt);
    return rc == SQLITE_DONE;
}

void SqliteStore::Close() {
    for (auto& [sql, stmt] : m_statementCache) {
        if (stmt) {
            sqlite3_finalize(stmt);
        }
    }
    m_statementCache.clear();

    if (m_db) {
        sqlite3_close(m_db);
        m_db = nullptr;
    }
}

sqlite3_stmt* SqliteStore::GetOrCreateStatement(std::string_view sql) {
    std::string sqlStr(sql);
    auto it = m_statementCache.find(sqlStr);
    if (it != m_statementCache.end()) {
        sqlite3_reset(it->second);
        sqlite3_clear_bindings(it->second);
        return it->second;
    }

    sqlite3_stmt* stmt = nullptr;
    int rc = sqlite3_prepare_v2(m_db, sqlStr.c_str(), static_cast<int>(sqlStr.length()), &stmt, nullptr);
    if (rc == SQLITE_OK && stmt) {
        m_statementCache[sqlStr] = stmt;
        return stmt;
    }
    return nullptr;
}

void SqliteStore::BindParameters(sqlite3_stmt* stmt, const std::vector<std::string>& params) {
    for (size_t i = 0; i < params.size(); ++i) {
        int idx = static_cast<int>(i + 1);
        sqlite3_bind_text(stmt, idx, params[i].c_str(), static_cast<int>(params[i].length()), SQLITE_TRANSIENT);
    }
}

DbResult SqliteStore::Execute(std::string_view sql, const std::vector<std::string>& params) {
    std::lock_guard<std::mutex> lock(m_mutex);
    DbResult result;
    if (!m_db) {
        result.errorMessage = "Database not open";
        return result;
    }

    sqlite3_stmt* stmt = GetOrCreateStatement(sql);
    if (!stmt) {
        result.errorMessage = sqlite3_errmsg(m_db);
        return result;
    }

    BindParameters(stmt, params);

    int rc = sqlite3_step(stmt);
    if (rc == SQLITE_DONE || rc == SQLITE_ROW) {
        result.success = true;
        result.rowsAffected = sqlite3_changes(m_db);
        result.lastInsertRowId = sqlite3_last_insert_rowid(m_db);
        result.jsonResult = "[]";
    } else {
        result.errorMessage = sqlite3_errmsg(m_db);
    }

    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    return result;
}

DbResult SqliteStore::Query(std::string_view sql, const std::vector<std::string>& params) {
    std::lock_guard<std::mutex> lock(m_mutex);
    DbResult result;
    if (!m_db) {
        result.errorMessage = "Database not open";
        return result;
    }

    sqlite3_stmt* stmt = GetOrCreateStatement(sql);
    if (!stmt) {
        result.errorMessage = sqlite3_errmsg(m_db);
        return result;
    }

    BindParameters(stmt, params);

    std::ostringstream json;
    json << "[";
    bool firstRow = true;

    int colCount = sqlite3_column_count(stmt);
    while (sqlite3_step(stmt) == SQLITE_ROW) {
        if (!firstRow) json << ",";
        firstRow = false;
        json << "{";

        for (int i = 0; i < colCount; ++i) {
            if (i > 0) json << ",";
            const char* colName = sqlite3_column_name(stmt, i);
            AppendJsonString(json, colName ? colName : "");
            json << ":";

            int colType = sqlite3_column_type(stmt, i);
            switch (colType) {
                case SQLITE_INTEGER:
                    json << sqlite3_column_int64(stmt, i);
                    break;
                case SQLITE_FLOAT: {
                    const double d = sqlite3_column_double(stmt, i);
                    if (std::isfinite(d)) json << d;
                    else json << "null";
                    break;
                }
                case SQLITE_TEXT: {
                    const unsigned char* text = sqlite3_column_text(stmt, i);
                    AppendJsonString(json, reinterpret_cast<const char*>(text));
                    break;
                }
                case SQLITE_NULL:
                default:
                    json << "null";
                    break;
            }
        }
        json << "}";
    }

    json << "]";
    result.success = true;
    result.jsonResult = json.str();

    sqlite3_reset(stmt);
    sqlite3_clear_bindings(stmt);
    return result;
}

} // namespace Feather
