# Run Feather on a Windows VPS

Copy the full package to the VPS. Keep `feather.exe`, `agent-panel`, and `extensions` together. Sign in to Windows over Remote Desktop and launch `feather.exe` there. Do not sign out or stop the VPS when leaving; close the Remote Desktop connection instead.

The in-app AI uses the bundled `agent-panel/bin/agent-browser.exe` to control website panels. Run `scripts/build.ps1` before packaging; it stages agent-browser automatically. Feather exposes WebView2 CDP on local port 9333 for this connection. Set `FEATHER_CDP_PORT` before launching if that port is occupied.

## Agent

Open **Agent → Settings** in Feather. For an AI API inside Feather, select DeepSeek, Gemini, ChatGPT / OpenAI, or Claude, paste that provider's API key, and click **Save** then **Test connection**. Keys are stored in the VPS Windows user's Credential Manager. Set the model field to a model available to your API account. Feather must remain running on the VPS for the Agent to work after Remote Desktop disconnects.

For an agent running **on the same VPS**, click **Enable local pairing**. Copy the token shown in Settings. Feather listens only on `127.0.0.1:8788`; no public firewall port is needed. The token is required in `Authorization: Bearer <token>` on every request:

- `GET /v1/state` returns the workspace observation and panel list.
- `GET /v1/tools` lists the actions Feather accepts.
- `POST /v1/action` accepts one action, for example `{"name":"survey_panels","args":{}}`. It returns the result after Feather applies its Agent approval prompts.

The pairing switch and token remain on this Windows account after an app restart. Disable local pairing in Settings to stop the listener. Keep the token private; anyone with it on the VPS can request Agent actions.

The in-app agent ships with a bundled platform playbook at `agent-panel/skills/feather/SKILL.md` (exact tool arguments, known SportyBet/Betano URLs, no-proxy blocker rules). Built-in AI mode injects it into every request automatically; external and paired agents can load it with `POST /v1/action` body `{"name":"use_skill","args":{"name":"feather"}}`.

On the first Remote Desktop launch, Feather automatically prepares Windows to keep the session signed in and prevent sleep. Windows may ask for administrator approval once. Keep the app files together so it can find its setup helper. Your VPS provider or organization may enforce different session limits.

Feather automatically starts recording when Remote Desktop disconnects and finishes that run when you reconnect. You can also expand **VPS connection test** at the bottom of the sidebar to start a 5-minute or 60-minute run manually. Reconnect and inspect the timestamps, connection state, and browser input results. Export writes `feather_profile/sportly/vps-test-results.json`. This diagnostic tests browser input in the local control deck. It does not claim that third-party sites or all extensions stayed healthy. Do not use account panels as a test fixture.
