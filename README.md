# Zenith Hub

A store for every Zenith app, on Windows, Mac, Linux, Android and Android TV.

- On start it checks the device and shows the apps (and download type) that fit it. Change either in Settings.
- Apps that aren't out for this device are greyed out with **Request**, which sends the developer the app wanted and the device's basic specs.
- The catalog lives in the Zenith Accounts worker (`accounts/src/hub.js` in the Zenith repo) and is built from the latest GitHub releases, so new apps and versions appear without updating Hub.

Build: `npm install`, then `npx tauri build` (desktop) or `npx tauri android build --apk` (Android, Android TV).
