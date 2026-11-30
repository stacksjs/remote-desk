# Remote Desk

A standalone macOS and web remote desktop app built with [Stacks](https://stacksjs.org), STX, Craft, and [`ts-remote-desk`](https://github.com/stacksjs/ts-remote-desk).

## Features

- **9-digit Desk ID**: Share this Mac in one click or connect to another computer using its 9-digit Desk ID.
- **Explicit Approval & Unattended PIN**: Approve incoming peers for full control or view-only access, or set a locally stored salted scrypt PIN.
- **Built-in Zero-Storage Relay**: Start a local WebSocket relay directly in the app or point to any self-hosted `localtunnels` relay.
- **Address Book & Recent Sessions**: Save frequently accessed Macs and servers for one-click connections.
- **Live Viewer Controls**: Switch stream quality (`Lossless`, `High`, `Balanced`, `Low`), send macOS shortcut keys, sync clipboard, and transfer files.

## Quick Start

```bash
bun install
./buddy dev          # Run web + STX app UI at http://localhost:3000/app
bun run dev:desktop  # Open the native macOS Craft desktop app
bun run build:desktop
```

## License

MIT
