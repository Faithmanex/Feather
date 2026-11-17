// Project Feather - Automation Worker Extension
// Runs inside the isolated "FeatherAutomation" V8 context.
// Main-world scripts have ZERO access to `feather` or `__FEATHER_SECRET`.

console.log("[FeatherExt] Automation Worker loaded in isolated context.");

async function runAutomationPipeline() {
  try {
    console.log("[FeatherExt] Initializing SQLite schema...");
    await feather.db.exec(
      "CREATE TABLE IF NOT EXISTS task_log (" +
      "id INTEGER PRIMARY KEY AUTOINCREMENT, " +
      "task_name TEXT NOT NULL, " +
      "status TEXT NOT NULL, " +
      "created_at DATETIME DEFAULT CURRENT_TIMESTAMP" +
      ");"
    );

    console.log("[FeatherExt] Committing test log entry...");
    const insertRes = await feather.db.exec(
      "INSERT INTO task_log (task_name, status) VALUES (?, ?);",
      ["soak_test_cycle_1", "COMPLETED"]
    );
    console.log("[FeatherExt] Insert complete. RowId:", insertRes.lastInsertRowId);

    console.log("[FeatherExt] Querying task log...");
    const rows = await feather.db.query("SELECT * FROM task_log ORDER BY id DESC LIMIT 5;");
    console.log("[FeatherExt] Recent tasks:", JSON.stringify(rows));

    console.log("[FeatherExt] Testing trusted input dispatch...");
    await feather.input.click(100, 100);

    console.log("[FeatherExt] Testing off-thread WinHTTP fetch...");
    const httpRes = await feather.net.fetch("https://httpbin.org/get");
    console.log("[FeatherExt] WinHTTP status:", httpRes.status);

    console.log("[FeatherExt] Automation pipeline completed successfully.");
  } catch (err) {
    console.error("[FeatherExt] Pipeline encountered error:", err);
  }
}

// Trigger automation once DOM is interactive
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", runAutomationPipeline);
} else {
  runAutomationPipeline();
}
