import type { DeskRelayOptions, DeskSocketData } from 'ts-remote-desk'
import { DeskRelay } from 'ts-remote-desk'

export type HardenedSocketData = DeskSocketData
export type HardenedDeskRelayOptions = DeskRelayOptions

/**
 * Re-export of `DeskRelay` from `ts-remote-desk` (>= v0.1.3), which natively
 * enforces host Desk ID ownership, strict session socket membership and
 * direction checks, pending-request TTL sweeping, and per-IP rate limits.
 */
export class HardenedDeskRelay extends DeskRelay {
  constructor(options: HardenedDeskRelayOptions = {}) {
    super(options)
  }
}
