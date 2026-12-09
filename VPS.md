# Run Feather on a Windows VPS

Copy the full package to the VPS. Keep `feather.exe`, `agent-panel`, and `extensions` together. Sign in to Windows over Remote Desktop and launch `feather.exe` there. Do not sign out or stop the VPS when leaving; close the Remote Desktop connection instead.

On the first Remote Desktop launch, Feather automatically prepares Windows to keep the session signed in and prevent sleep. Windows may ask for administrator approval once. Keep the app files together so it can find its setup helper. Your VPS provider or organization may enforce different session limits.

Feather automatically starts recording when Remote Desktop disconnects and finishes that run when you reconnect. You can also expand **VPS connection test** at the bottom of the sidebar to start a 5-minute or 60-minute run manually. Reconnect and inspect the timestamps, connection state, and browser input results. Export writes `feather_profile/sportly/vps-test-results.json`. This diagnostic tests browser input in the local control deck. It does not claim that third-party sites or all extensions stayed healthy. Do not use account panels as a test fixture.
