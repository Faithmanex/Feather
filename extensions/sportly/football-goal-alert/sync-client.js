/**
 * Sportly Multi-Account Sync Client
 * Runs in extension content script context. Connects to the local WebSocket Hub
 * for sub-millisecond action replication, hotkey mirroring, and real-time telemetry.
 */
(() => {
  if (typeof window !== "undefined" && window !== window.top) return;

  const DEFAULT_HUB_URL = "ws://127.0.0.1:8787";

  class SportlySyncClient {
    constructor(options = {}) {
      this.hubUrl = options.hubUrl || this._resolveHubUrl();
      this.instanceId = this._resolveInstanceId(options.instanceId);
      this.role = this._resolveRole(options.role);
      this.multiplier = parseFloat(options.multiplier || (sessionStorage.getItem("fpc_sync_multiplier") || sessionStorage.getItem("sbfb_sync_multiplier")) || "1.0");
      this.maxStake = parseFloat(options.maxStake || (sessionStorage.getItem("fpc_sync_maxstake") || sessionStorage.getItem("sbfb_sync_maxstake")) || "0");
      this.platform = options.platform || (typeof location !== "undefined" && location.hostname.includes("football.com") ? "football" : "sportybet");
      this.label = options.label || this.instanceId;

      this.ws = null;
      this.connected = false;
      this.reconnectTimer = null;
      this.reconnectDelay = 600;
      this._heartbeat = null;
      this._watchdogInterval = null;
      this.lastMessageTime = 0;
      this.connectedAt = 0;
      this._hasAttemptedConnect = false;
      this.listeners = {
        action: [],
        clientList: [],
        telemetry: [],
        config: [],
        status: []
      };

      this.lastPing = 0;
      this.latencyMs = 0;

      // Clean disconnect on tab unload
      if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener("beforeunload", () => {
          this.destroy();
        }, { once: true });
      }
    }

    _resolveHubUrl(explicitUrl) {
      if (explicitUrl) return explicitUrl;
      try {
        const rootHub = document.documentElement && (document.documentElement.getAttribute("data-sbfb-hub") || document.documentElement.dataset.sbfbHub);
        if (rootHub) return rootHub;
        const urlParams = new URLSearchParams(window.location.search);
        const qHub = urlParams.get("sync_hub") || urlParams.get("hub");
        if (qHub) {
          sessionStorage.setItem("sbfb_sync_hub", qHub);
          return qHub;
        }
        const saved = (sessionStorage.getItem("fpc_sync_hub") || sessionStorage.getItem("sbfb_sync_hub"));
        if (saved) return saved;
      } catch (_) {}
      return DEFAULT_HUB_URL;
    }

    _resolveInstanceId(explicitId) {
      let base = "";
      if (explicitId) {
        base = String(explicitId).trim();
      } else {
        try {
          const rootInst = document.documentElement && (document.documentElement.getAttribute("data-sbfb-instance") || document.documentElement.dataset.sbfbInstance);
          if (rootInst) base = String(rootInst).trim();
          if (!base) {
            const urlParams = new URLSearchParams(window.location.search);
            const qInst = urlParams.get("inst") || urlParams.get("run") || urlParams.get("instance");
            if (qInst) {
              base = String(qInst).trim();
              sessionStorage.setItem("sbfb_instance_id", base);
            }
          }
          if (!base) {
            const saved = (sessionStorage.getItem("fpc_instance_id") || sessionStorage.getItem("sbfb_instance_id"));
            if (saved) base = saved;
          }
        } catch (_) {}
        if (!base) {
          // Stable per session, but the document nonce below still makes every
          // tab/window unique.
          base = "inst-" + Math.floor(1000 + Math.random() * 9000);
          try { sessionStorage.setItem("sbfb_instance_id", base); } catch (_) {}
        }
      }

      // sessionStorage is copied when a tab is duplicated, and two extension
      // copies can load the same page — both would otherwise register the same
      // ID and fight over the hub (never-ending evict/reconnect loop). A fresh
      // per-document nonce guarantees each live document gets its own ID.
      this.instanceBaseId = base;
      const nonce = Math.random().toString(36).slice(2, 8);
      return `${base}-${nonce}`;
    }

    _resolveRole(explicitRole) {
      if (explicitRole) return explicitRole;
      try {
        const rootRole = document.documentElement && (document.documentElement.getAttribute("data-sbfb-role") || document.documentElement.dataset.sbfbRole);
        if (rootRole && (rootRole === "master" || rootRole === "follower" || rootRole === "independent")) return rootRole;
        const urlParams = new URLSearchParams(window.location.search);
        const qRole = urlParams.get("sync_role") || urlParams.get("role");
        if (qRole && (qRole === "master" || qRole === "follower" || qRole === "independent")) {
          sessionStorage.setItem("sbfb_sync_role", qRole);
          return qRole;
        }
        const saved = (sessionStorage.getItem("fpc_sync_role") || sessionStorage.getItem("sbfb_sync_role"));
        if (saved && (saved === "master" || saved === "follower" || saved === "independent")) {
          return saved;
        }
        // If the instance base is inst-1 or run1, default to master; otherwise independent
        const id = this.instanceBaseId || "";
        if (id.endsWith("1") || id.includes("run1") || id.includes("inst-1")) {
          return "master";
        }
      } catch (_) {}
      return "independent";
    }

    connect() {
      if (this.role === "independent") {
        this._emitStatus("OFF", "Multi-Sync disabled (independent mode)");
        return;
      }

      if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
        return;
      }

      // Keep the offline state visible during automatic retries instead of
      // flashing between CONNECTING and DISCONNECTED every few seconds.
      if (!this._hasAttemptedConnect) this._emitStatus("CONNECTING");
      this._hasAttemptedConnect = true;

      try {
        console.debug(`[SyncClient] Connecting to Hub at: ${this.hubUrl} as ${this.role} (ID: ${this.instanceId})`);
        this.ws = new WebSocket(this.hubUrl);
      } catch (err) {
        console.debug(`[SyncClient] WebSocket creation failed for ${this.hubUrl}:`, err.message);
        this._emitStatus("DISCONNECTED", err.message);
        if (this.role !== "independent") this._scheduleReconnect();
        return;
      }

      this.ws.onopen = () => {
        this.connected = true;
        this.connectedAt = Date.now();
        this.lastMessageTime = Date.now();
        this.reconnectDelay = 600;
        // REGISTER goes out first so the hub knows this socket's role before any
        // action/config frame is processed on the same connection.
        this._sendRegister();
        this._emitStatus("CONNECTED");
        this._startHeartbeat();
        this._startWatchdog();
      };

      this.ws.onmessage = (event) => {
        this.lastMessageTime = Date.now();
        if (!event || event.data == null) return;
        try {
          let raw = event.data;
          if (typeof raw !== "string") {
            raw = raw.toString();
          }
          const msg = JSON.parse(raw);
          if (msg && typeof msg === "object") {
            this._handleMessage(msg);
          }
        } catch (e) {
          console.error("[SyncClient Error] Failed to parse incoming WebSocket message:", e.message, {
            error: e.stack || e.toString(),
            rawPayload: event.data,
            hubUrl: this.hubUrl
          });
        }
      };

      this.ws.onclose = (event) => {
        const code = event ? event.code : "unknown";
        const reason = (event && event.reason) || (code === 1006 ? "Hub server offline or connection refused (127.0.0.1:8787)" : "Connection closed");
        const wasClean = event ? event.wasClean : false;
        console.debug(`[SyncClient] WebSocket disconnected from ${this.hubUrl} (Code: ${code}, Reason: "${reason}", Clean: ${wasClean})`);
        this._cleanupConnectionState();
        this._emitStatus("DISCONNECTED", `Closed (${code}): ${reason}`);
        if (this.role !== "independent") {
          this._scheduleReconnect();
        }
      };

      this.ws.onerror = (event) => {
        const stateNames = { 0: "CONNECTING", 1: "OPEN", 2: "CLOSING", 3: "CLOSED" };
        const stateCode = this.ws ? this.ws.readyState : -1;
        const stateStr = stateNames[stateCode] || "UNKNOWN";
        console.debug(`[SyncClient] WebSocket connection failed for ${this.hubUrl} (ReadyState: ${stateStr}, Role: ${this.role})`);
      };
    }

    _cleanupConnectionState() {
      this.connected = false;
      if (this._heartbeat) {
        clearInterval(this._heartbeat);
        this._heartbeat = null;
      }
      if (this._watchdogInterval) {
        clearInterval(this._watchdogInterval);
        this._watchdogInterval = null;
      }
    }

    _startWatchdog() {
      if (this._watchdogInterval) clearInterval(this._watchdogInterval);
      this._watchdogInterval = setInterval(() => {
        if (this.isConnected()) {
          const now = Date.now();
          const lastHeard = this.lastMessageTime || this.connectedAt || now;
          // If hub has been completely silent for > 25s, connection is likely half-open/dead
          if (now - lastHeard > 25000) {
            console.warn(`[SyncClient] Watchdog: Hub silent for ${Math.round((now - lastHeard) / 1000)}s. Triggering recovery reconnect...`);
            this._forceReconnect();
          }
        }
      }, 5000);
    }

    _forceReconnect() {
      this._cleanupConnectionState();
      if (this.ws) {
        try {
          this.ws.onopen = null;
          this.ws.onmessage = null;
          this.ws.onclose = null;
          this.ws.onerror = null;
          this.ws.close();
        } catch (_) {}
        this.ws = null;
      }
      this._emitStatus("DISCONNECTED", "Watchdog timeout");
      this._scheduleReconnect();
    }

    _scheduleReconnect() {
      if (this.reconnectTimer) return;
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        this.reconnectDelay = Math.min(this.reconnectDelay * 1.5, 5000);
        this.connect();
      }, this.reconnectDelay);
    }

    _sendRegister() {
      if (!this.isConnected()) return;
      this.send({
        type: "REGISTER",
        instanceId: this.instanceId,
        role: this.role,
        platform: this.platform,
        multiplier: this.multiplier,
        label: this.label
      });
    }

    _startHeartbeat() {
      if (this._heartbeat) clearInterval(this._heartbeat);
      this._heartbeat = setInterval(() => {
        if (this.isConnected()) {
          this.lastPing = Date.now();
          this.send({ type: "PING", timestamp: this.lastPing });
        }
      }, 8000);
    }

    _handleMessage(msg) {
      if (!msg || !msg.type) return;

      switch (msg.type) {
        case "WELCOME":
        case "REGISTER_ACK":
          break;

        case "CLIENT_LIST":
          this._emit("clientList", msg.clients || []);
          break;

        case "EXECUTE_ACTION":
          // Follower receives an action broadcasted from master
          if (this.role === "follower") {
            this._emit("action", msg);
          }
          break;

        case "FOLLOWER_TELEMETRY":
          // Master receives status update from a follower
          if (this.role === "master") {
            this._emit("telemetry", msg);
          }
          break;

        case "SYNC_CONFIG":
          // Follower receives the master's full settings snapshot. Followers are
          // an exact mirror, so this is applied wholesale (see content.js).
          if (this.role === "follower" && msg.config && typeof msg.config === "object") {
            this._emit("config", msg);
          }
          break;

        case "PONG":
          this.lastMessageTime = Date.now();
          if (msg.clientTime) {
            this.latencyMs = Math.max(0, Date.now() - msg.clientTime);
          }
          break;

        default:
          break;
      }
    }

    send(data) {
      if (!this.isConnected()) {
        console.warn(`[SyncClient] Cannot send message: WebSocket is not connected (ReadyState: ${this.ws ? this.ws.readyState : "null"})`, {
          data,
          role: this.role,
          instanceId: this.instanceId
        });
        return false;
      }
      try {
        const payload = typeof data === "string" ? data : JSON.stringify(data);
        this.ws.send(payload);
        return true;
      } catch (e) {
        console.error("[SyncClient Error] Failed to transmit message through WebSocket:", e.message, {
          error: e.stack || e.toString(),
          data
        });
        return false;
      }
    }

    destroy() {
      this._cleanupConnectionState();
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      if (this.ws) {
        try {
          this.ws.onopen = null;
          this.ws.onmessage = null;
          this.ws.onclose = null;
          this.ws.onerror = null;
          this.ws.close();
        } catch (_) {}
        this.ws = null;
      }
    }

    setRole(newRole) {
      if (newRole !== "master" && newRole !== "follower" && newRole !== "independent") return;
      this.role = newRole;
      this._hasAttemptedConnect = false;
      try { sessionStorage.setItem("sbfb_sync_role", newRole); } catch (_) {}
      if (newRole === "independent") {
        this.destroy();
        this._emitStatus("OFF", "Multi-Sync disabled");
        return;
      }
      if (this.isConnected()) {
        this.send({ type: "SET_ROLE", role: newRole });
        this.send({ type: "GET_CLIENTS" });
        if (newRole === "follower") this.requestConfig();
        this._emitStatus("CONNECTED");
      } else {
        this.reconnectDelay = 600;
        this.connect();
      }
    }

    setMultiplier(multiplier) {
      const m = Math.max(0.01, parseFloat(multiplier) || 1.0);
      this.multiplier = m;
      try { sessionStorage.setItem("sbfb_sync_multiplier", String(m)); } catch (_) {}
      if (this.isConnected()) {
        this.send({ type: "SET_CONFIG", multiplier: m });
      }
    }

    setMaxStake(maxStake) {
      const s = Math.max(0, parseFloat(maxStake) || 0);
      this.maxStake = s;
      try { sessionStorage.setItem("sbfb_sync_maxstake", String(s)); } catch (_) {}
    }

    broadcastAction(action, payload = {}) {
      if (this.role !== "master") return false;
      return this.send({
        type: "BROADCAST_ACTION",
        action,
        payload
      });
    }

    // Master -> followers: full settings snapshot. The hub stores the latest
    // snapshot and replays it to followers that connect or reconnect later.
    broadcastConfig(config) {
      if (this.role !== "master") return false;
      if (!config || typeof config !== "object") return false;
      return this.send({ type: "SYNC_CONFIG", config });
    }

    // Follower -> hub: ask for the master's latest snapshot after a runtime
    // role switch (fresh connects get it replayed on REGISTER).
    requestConfig() {
      if (this.role !== "follower") return false;
      return this.send({ type: "GET_CONFIG" });
    }

    sendTelemetry(data = {}) {
      return this.send({
        type: "TELEMETRY",
        instanceId: this.instanceId,
        ...data
      });
    }

    isConnected() {
      return !!(this.ws && this.ws.readyState === WebSocket.OPEN);
    }

    onAction(cb) { this.listeners.action.push(cb); }
    onClientList(cb) { this.listeners.clientList.push(cb); }
    onTelemetry(cb) { this.listeners.telemetry.push(cb); }
    onConfig(cb) { this.listeners.config.push(cb); }
    onStatus(cb) { this.listeners.status.push(cb); }

    _emit(event, data) {
      const cbs = this.listeners[event] || [];
      for (const cb of cbs) {
        try {
          cb(data);
        } catch (e) {
          console.error(`[SyncClient Error] Unhandled exception in '${event}' event listener:`, e.message, {
            error: e.stack || e.toString(),
            event,
            data
          });
        }
      }
    }

    _emitStatus(status, detail = "") {
      this._emit("status", {
        status,
        connected: this.connected,
        role: this.role,
        instanceId: this.instanceId,
        latencyMs: this.latencyMs,
        detail
      });
    }
  }

  // Export to window
  window.SportlySyncClient = SportlySyncClient;
})();
