# Near

**Every screen, right here.** Calm, Apple-native screen sharing, pair collaboration, and personal Mac control for **macOS**, **iOS**, **Android**, and **Web** — built with [Stacks](https://stacksjs.org), STX, Craft, and [`ts-remote-desk`](https://github.com/stacksjs/ts-remote-desk).

- **Live site:** [near.stacksjs.com](https://near.stacksjs.com) (future primary domain: `getnear.org`)
- **Zero-storage relay:** `wss://relay.near.stacksjs.com/desk/ws`

## Features

- **Personal Mac Control (AnyDesk-class, zero bloat):** Connect by 9-digit Near ID, QR code, or `near://connect/...` invite link with explicit approval or scrypt-hashed unattended PINs stored in your iOS/Android Keychain (with optional Face ID unlock).
- **Pair Collaboration (Tuple & Hopp-class, free & open):** Start an instant pairing room (`/join/<room>`) for up to 10 people with zero-install browser join, WebRTC Opus voice, live named peer cursors, click-through macOS screen annotations overlay, floating HUD pill, and 1-click driver handoff.
- **Privacy Shield:** Automatically excludes sensitive apps (`1Password`, `Messages`, `Mail`, `Slack`, `WhatsApp`, `Signal`, `Notification Center`) when sharing.
- **Native macOS Craftsmanship:** Direct CoreGraphics FFI input injection, multi-monitor origin mapping, menu bar tray, Launch at Login, floating drag-to-approve permissions helper with 1-click Relaunch, and standalone Apple Settings (`⌘,`).
- **Native iOS & Android Companion Apps:** Real UIKit `Switch`, `SegmentedControl`, SF Symbols, `Modal` sheets, `ActivityIndicator`, auto-reconnect, live online presence dots, multi-display picker, and Universal/App Links.
- **1-Command Self-Hosting:** `bun scripts/desk-relay.ts --host 0.0.0.0 --port 4443` — zero database, zero logs, zero persisted screen data.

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
