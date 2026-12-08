# Remote Desk

A self-hosted remote desktop app for **macOS**, **Web**, **iOS**, and **Android**, built with [Stacks](https://stacksjs.org), STX, Craft, and [`ts-remote-desk`](https://github.com/stacksjs/ts-remote-desk).

## Features

- **9-digit Desk ID**: Share this Mac in one click (auto-starting the local relay) or connect to another computer using its 9-digit Desk ID or `remotedesk://connect/...` invite link.
- **Explicit Approval & Unattended PIN**: Approve incoming peers for full control or view-only access, or set a locally stored salted scrypt PIN.
- **Pixel-Accurate Live Viewer**: Switch stream quality (`Lossless`, `High`, `Balanced`, `Low`), toggle Fit / 1:1 / Fullscreen, send right-click, double-click, and macOS shortcut keys, sync clipboard, and transfer files.
- **Address Book with Favorites**: Pin frequently accessed Macs to the top, search by name/ID/notes, and reconnect from recent sessions.
- **Standalone Apple System Settings (`⌘,`)**: Dedicated macOS Settings window with General, Appearance, Permissions & Relay, Software Update (live self-updater), and About panes that sync live across windows.
- **Companion Native iOS & Android Apps**: Built directly from STX via Craft (`resources/native/mobile/`) with precision pointer controls, clicks, scroll, remote typing, macOS shortcut bar, Siri Shortcuts, QR pairing, and Universal/App Link invite support.

## Quick Start

```bash
bun install
./buddy dev           # Web + STX app UI at http://localhost:3000/app
bun run dev:desktop   # Native macOS Craft desktop app
bun run build:desktop # Package macOS desktop app
bun run build:ios     # Generate native iOS Xcode project via Craft
bun run build:android # Build native Android APK via Craft & Gradle
bun run build:mobile  # Build both iOS and Android apps
```

## License

MIT
