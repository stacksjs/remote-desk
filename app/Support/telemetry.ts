import type { ErrorReportContext } from '@stacksjs/types'
import { log } from '@stacksjs/logging'
import monitoring from '../../config/monitoring'
import services from '../../config/services'

export function hqStatusFlags(): {
  bughq: boolean
  loghq: boolean
  analyticshq: boolean
  commshq: boolean
} {
  return {
    bughq: Boolean(services.bughq.key),
    loghq: Boolean(services.loghq.key),
    analyticshq: Boolean(services.analyticshq.project),
    commshq: Boolean(services.commshq.key),
  }
}

export function logEvent(message: string, context?: Record<string, unknown>): void {
  try {
    log.info(message, context || {})
  }
  catch {}
}

export function reportError(error: unknown, context?: ErrorReportContext): void {
  const err = error instanceof Error ? error : new Error(String(error))
  try {
    log.error(err.message, { ...context, stack: err.stack })
  }
  catch {}
  try {
    for (const reporter of monitoring.reporters || []) {
      reporter.report({ error: err, context })
      if (typeof reporter.flush === 'function')
        void reporter.flush().catch(() => {})
    }
  }
  catch {}
}
