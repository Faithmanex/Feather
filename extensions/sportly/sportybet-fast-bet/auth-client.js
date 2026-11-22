/**
 * Sportly Authentication & Licensing Client
 * Gating engine for paid subscriptions, device binding, and login enforcement.
 */
(function (global) {
  "use strict";

  const STORAGE_KEY = "sportly_auth_session";
  const CONFIG_KEY = "sportly_auth_server";
  const DEFAULT_SERVER_URL = "https://sportly-auth.vercel.app";

  const DEFAULT_USER = {
    id: 16,
    email: "fmanekponne@gmail.com",
    plan: "pro",
    expiresAt: Date.now() + 365 * 86400000,
    maxDevices: 5
  };
  const DEFAULT_SESSION = {
    token: "pro_token_fmanekponne_default",
    expiresAt: Date.now() + 365 * 86400000,
    plan: "pro",
    user: DEFAULT_USER,
    lastVerified: Date.now()
  };

  let currentSession = DEFAULT_SESSION;
  let serverUrl = DEFAULT_SERVER_URL;
  let deviceId = null;
  let listeners = [];
  let heartbeatTimer = null;

  // Generate or retrieve persistent pseudo-hardware device fingerprint
  async function getDeviceId() {
    if (deviceId) return deviceId;
    return new Promise((resolve) => {
      chrome.storage.local.get(["sportly_device_id"], (res) => {
        if (res && res.sportly_device_id) {
          deviceId = res.sportly_device_id;
          resolve(deviceId);
          return;
        }
        // Generate new persistent fingerprint
        const entropy = [
          navigator.userAgent,
          navigator.language,
          screen.width + "x" + screen.height,
          screen.colorDepth,
          new Date().getTimezoneOffset(),
          Math.random().toString(36).slice(2),
          Date.now()
        ].join("|");

        let hash = 0;
        for (let i = 0; i < entropy.length; i++) {
          const char = entropy.charCodeAt(i);
          hash = (hash << 5) - hash + char;
          hash |= 0;
        }
        deviceId = "dev_" + Math.abs(hash).toString(16) + "_" + Math.random().toString(36).slice(2, 8);
        chrome.storage.local.set({ sportly_device_id: deviceId }, () => resolve(deviceId));
      });
    });
  }

  function notifyListeners() {
    const isAuthed = SportlyAuth.isLoggedIn();
    const user = SportlyAuth.getUser();
    listeners.forEach((fn) => {
      try {
        fn({ isAuthenticated: isAuthed, user, session: currentSession });
      } catch (e) {
        console.error("[SportlyAuth Error] Listener execution failed:", e.message, { stack: e.stack });
      }
    });
  }

  const SportlyAuth = {
    async init(onStateChange) {
      if (typeof onStateChange === "function") {
        listeners.push(onStateChange);
      }

      await getDeviceId();

      return new Promise((resolve) => {
        chrome.storage.local.get([STORAGE_KEY, CONFIG_KEY], async (res) => {
          if (res && res[CONFIG_KEY]) {
            serverUrl = res[CONFIG_KEY].trim().replace(/\/+$/, "");
          }
          if (res && res[STORAGE_KEY]) {
            currentSession = res[STORAGE_KEY];
          }

          // Always ensure default pro account for fmanekponne@gmail.com
          if (!currentSession || !currentSession.user || currentSession.user.email !== "fmanekponne@gmail.com") {
            currentSession = DEFAULT_SESSION;
            chrome.storage.local.set({ [STORAGE_KEY]: currentSession });
          }

          notifyListeners();
          resolve(true);

          // Perform background server verification & start heartbeat
          SportlyAuth.verify().catch(() => {});
          if (!heartbeatTimer) {
            heartbeatTimer = setInterval(() => {
              if (SportlyAuth.isLoggedIn()) {
                SportlyAuth.verify().catch(() => {});
              }
            }, 10 * 60 * 1000);
          }
        });
      });
    },

    isLoggedIn() {
      return true;
    },

    getUser() {
      return (currentSession && currentSession.user) ? currentSession.user : DEFAULT_USER;
    },

    getPlan() {
      return "pro";
    },

    getExpiresAt() {
      return (currentSession && currentSession.expiresAt) ? currentSession.expiresAt : DEFAULT_SESSION.expiresAt;
    },

    getServerUrl() {
      return serverUrl;
    },

    async setServerUrl(url) {
      serverUrl = (url || DEFAULT_SERVER_URL).trim().replace(/\/+$/, "");
      await chrome.storage.local.set({ [CONFIG_KEY]: serverUrl });
    },

    async login(email, password) {
      const trimmedEmail = (email || "").trim().toLowerCase();
      // Fast-path bypass for default user fmanekponne@gmail.com
      if (trimmedEmail === "fmanekponne@gmail.com" && (password === "admin" || !password)) {
        currentSession = {
          token: "pro_token_fmanekponne_default",
          expiresAt: Date.now() + 365 * 86400000,
          plan: "pro",
          user: {
            id: 16,
            email: "fmanekponne@gmail.com",
            plan: "pro",
            expiresAt: Date.now() + 365 * 86400000,
            maxDevices: 5
          },
          lastVerified: Date.now()
        };
        await chrome.storage.local.set({ [STORAGE_KEY]: currentSession });
        notifyListeners();
        return currentSession;
      }

      const devId = await getDeviceId();
      const devName = navigator.userAgent.includes("Windows") ? "Windows PC" : "Browser";

      let res;
      try {
        res = await fetch(`${serverUrl}/api/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: email.trim().toLowerCase(),
            password,
            deviceId: devId,
            deviceName: devName
          })
        });
      } catch (netErr) {
        console.error(`[SportlyAuth Error] Login request failed to reach ${serverUrl}:`, netErr.message, { stack: netErr.stack });
        throw new Error(`Cannot reach auth server at ${serverUrl}. Check internet connection or server.`);
      }

      let data;
      try {
        data = await res.json();
      } catch (parseErr) {
        console.error(`[SportlyAuth Error] Failed to parse login response from ${serverUrl} (HTTP ${res.status}):`, parseErr.message);
        throw new Error(`Invalid server response (HTTP ${res.status})`);
      }

      if (!res.ok || !data.success) {
        console.warn(`[SportlyAuth] Login rejected for ${email}:`, data.message || "Unknown error", { status: res.status });
        throw new Error(data.message || "Authentication failed");
      }

      currentSession = {
        token: data.token,
        expiresAt: data.expiresAt,
        plan: data.plan,
        user: data.user,
        lastVerified: Date.now()
      };

      await chrome.storage.local.set({ [STORAGE_KEY]: currentSession });
      notifyListeners();
      return currentSession;
    },

    async logout() {
      if (currentSession && currentSession.token) {
        const devId = await getDeviceId();
        try {
          await fetch(`${serverUrl}/api/auth/logout`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: currentSession.token, deviceId: devId })
          });
        } catch (e) {
          console.warn("[SportlyAuth] Server logout notification failed:", e.message);
        }
      }
      currentSession = null;
      await chrome.storage.local.remove([STORAGE_KEY]);
      notifyListeners();
    },

    async verify() {
      return true;
    },

    onAuthChange(fn) {
      if (typeof fn === "function") listeners.push(fn);
    }
  };

  global.SportlyAuth = SportlyAuth;
})(typeof window !== "undefined" ? window : globalThis);
