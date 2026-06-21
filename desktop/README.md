# Gabby — Desktop (Electron)

A native desktop wrapper around the existing web app (`../index.html`). It
reuses the **same single HTML file** as the renderer, so everything you build
on the web stays in sync — the desktop build just adds an OS-level *native
bridge* that gives Gabby awareness the browser can't reach.

## What the desktop edition adds over the browser

| Capability | Browser (PWA) | Desktop (Electron) |
|------------|:--:|:--:|
| Battery %, online/offline, location | ✅ | ✅ |
| In-app presence (active/idle/away) | ✅ | ✅ |
| **System-wide idle time** (whole OS, not just the app) | ❌ | ✅ |
| **Screen lock / unlock** events | ❌ | ✅ |
| **Suspend / resume** (sleep/wake) events | ❌ | ✅ |
| **Power source** (battery ↔ AC) events | ❌ | ✅ |
| **CPU load + RAM usage** | ❌ | ✅ |
| **Native OS notifications** | partial | ✅ |
| **Runs in the background** (tray icon) | ❌ | ✅ |

`index.html` feature-detects the bridge (`window.jervisNative`). On the web it
behaves exactly as before; on desktop it upgrades `SENSE` with the native
signals and feeds them into Gabby's prompt and HUD automatically.

## Run it (development)

```bash
cd desktop
npm install      # downloads Electron (needs network access once)
npm start        # launches the desktop app
```

The window loads `../index.html`. Open ⚙ Settings exactly as on the web to
connect Gabby's brain / Anthropic key. Closing the window hides Gabby to the
system tray (she keeps watching); use the tray menu → **Quit** to fully exit.

## Build installers (optional)

```bash
cd desktop
npm run dist     # builds for your current OS into desktop/dist/
```

Targets: macOS (`.dmg`/`.app`), Windows (NSIS installer), Linux (`AppImage`).
The web assets are bundled automatically via `extraResources` (see
`package.json` → `build.extraResources`).

## Security posture

- `contextIsolation: true`, `nodeIntegration: false` — the page has **no** raw
  Node access.
- The renderer only sees the small, read-only API defined in `preload.js`.
- External links open in your real browser, never inside the app shell.

## Architecture

```
desktop/
  main.js      # Electron main process: window, tray, OS sensors, IPC
  preload.js   # contextBridge → window.jervisNative (the only exposed surface)
  package.json # scripts + electron-builder config
../index.html  # the renderer — shared with the web build, unchanged in spirit
```
