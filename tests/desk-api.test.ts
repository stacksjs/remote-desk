import { describe, expect, it } from 'bun:test'
import { validateDeskInputEvent } from '../app/Support/desk-security'
import {
  buildKeyEvent,
  buildMouseButtonEvent,
  buildMouseMoveEvent,
  buildScrollEvent,
  collectKeyModifiers,
  formatDeskCode,
  formatDuration,
  formatPartialDeskCode,
  isActiveSessionState,
  isValidRelayUrlClient,
} from '../resources/functions/desk-api'

describe('desktop client API & input helpers', () => {
  it('recognizes all live ts-remote-desk session states', () => {
    expect(isActiveSessionState('connecting')).toBe(true)
    expect(isActiveSessionState('awaiting-approval')).toBe(true)
    expect(isActiveSessionState('connected')).toBe(true)
    expect(isActiveSessionState('view-only')).toBe(true)
    expect(isActiveSessionState('idle')).toBe(false)
    expect(isActiveSessionState('error')).toBe(false)
    expect(isActiveSessionState('active')).toBe(false)
  })

  it('builds DeskInputEvent payloads accepted by the server validator', () => {
    expect(validateDeskInputEvent(buildMouseMoveEvent(0.4, 0.6))).toEqual({
      kind: 'mouse-move',
      x: 0.4,
      y: 0.6,
    })

    expect(validateDeskInputEvent(buildMouseButtonEvent('mouse-down', 0.2, 0.8, 'right'))).toEqual({
      kind: 'mouse-down',
      x: 0.2,
      y: 0.8,
      button: 'right',
    })

    expect(validateDeskInputEvent(buildScrollEvent(0.5, 0.5, 1.4, -40.2))).toEqual({
      kind: 'scroll',
      x: 0.5,
      y: 0.5,
      dx: 1,
      dy: -40,
    })

    const mods = collectKeyModifiers({ metaKey: true, shiftKey: true })
    expect(validateDeskInputEvent(buildKeyEvent('k', mods, 'KeyK'))).toEqual({
      kind: 'key',
      key: 'k',
      code: 'KeyK',
      action: 'press',
      modifiers: { meta: true, ctrl: false, alt: false, shift: true },
    })
  })

  it('formats Desk IDs, durations, and validates WebSocket relay URLs', () => {
    expect(formatDeskCode('482910374')).toBe('482 910 374')
    expect(formatPartialDeskCode('48291')).toBe('482 91')
    expect(formatDuration(125)).toBe('2m 5s')
    expect(isValidRelayUrlClient('wss://relay.desk.localtunnel.dev/desk/ws')).toBe(true)
    expect(isValidRelayUrlClient('http://relay.desk.localtunnel.dev')).toBe(false)
  })
})
