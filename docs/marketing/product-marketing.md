# Near — Product Marketing Brief

- **Brand Name:** Near
- **Active Domain:** `https://near.stacksjs.com` (relay: `wss://relay.near.stacksjs.com/desk/ws`)
- **Primary Future Domain:** `https://getnear.org`
- **Repository:** `stacksjs/remote-desk` (bundle IDs retained for TestFlight / macOS updater continuity)

## Positioning
Near is a calm, native screen-sharing, pair collaboration, and personal Mac control app for macOS, iOS, and Android.

- **One-line promise:** *Every screen, right here.*
- **Category:** Personal Remote Control + Calm Pair Collaboration (unifying AnyDesk, Tuple, and Hopp in one native tool).
- **Primary audiences:**
  1. **Minimalists, designers, creators, and indie makers** who want to reach their studio Mac from an iPhone or iPad, share work with a collaborator over a link, and keep private apps hidden automatically — without enterprise bloat or \$30/seat subscriptions.
  2. **Software engineers and small teams** who want sub-millisecond CoreGraphics input, instant control handoff, multi-cursor annotations, zero-install browser guest rooms, and 1-command self-hosting on their own infrastructure.

## Verified Differentiators
- **Apple-native craft:** Real UIKit controls on iOS, native macOS menu bar tray, click-through screen annotations overlay, floating HUD pill, and direct CoreGraphics FFI input injection.
- **Privacy Shield:** Automatically excludes sensitive apps (`1Password`, `Messages`, `Mail`, `Slack`, `WhatsApp`, `Signal`, `Notification Center`) when sharing.
- **Zero-install guest rooms (`/join/<room>`):** Invite up to 10 people with a single URL — guests view, speak via WebRTC Opus audio, draw fading annotations, and swap driver control without downloading a desktop app.
- **One app for solo + pairing:** Control your own unattended Mac from iPhone with Face ID-protected PINs, OR open a live pairing room with a teammate.
- **Open & self-hostable:** Free for personal use; run your own zero-storage relay in one command (`bun scripts/desk-relay.ts`) or use the managed cloud relay.

## Competitive Frame
| Capability | Near | Tuple (\$30/seat/mo) | Hopp | AnyDesk |
| --- | --- | --- | --- | --- |
| Native iOS & Android remote control | Yes (UIKit + Android) | No | No | Yes (bloated) |
| Instant browser guest join (`/join`) | Yes (0-install) | No | Partial | No |
| Multi-cursor + fading annotations | Yes (click-through) | Yes | Yes | Basic |
| Unattended Mac access + Face ID PIN | Yes | No | No | Paid |
| Privacy Shield app exclusion | Yes | No | No | No |
| 1-command self-hostable relay | Yes | No | Self-host complex | No |
| Price | Free & open | \$30/user/mo | Open / hosted | \$22.90+/mo |
