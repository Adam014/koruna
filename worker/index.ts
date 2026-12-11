// Same-origin API for the CNB daily rates. The browser cannot call cnb.cz directly
// (its Access-Control-Allow-Origin header never matches a third-party origin), so this
// Worker fetches the file, parses it and returns the rates as JSON.
// docs/decisions/0001, 0007 and 0004.

import { parseDailyRates, type DailyRates } from '../src/rates/parse'

const CNB_DAILY_URL =
  'https://www.cnb.cz/en/financial-markets/foreign-exchange-market/central-bank-exchange-rate-fixing/central-bank-exchange-rate-fixing/daily.txt'

// CNB publishes once per working day (~14:30 CET); a few minutes is fresh enough.
const CACHE_SECONDS = 300
// How long the last good rates stay available for when CNB is down. A week
// covers the longest run of CNB holidays.
const LAST_GOOD_SECONDS = 7 * 24 * 60 * 60
const UPSTREAM_TIMEOUT_MS = 5000

function error(
  status: number,
  message: string,
  headers?: Record<string, string>,
): Response {
  return new Response(message, {
    status,
    headers: { 'Cache-Control': 'no-store', ...headers },
  })
}

function json(rates: DailyRates, cacheControl: string): Response {
  return new Response(JSON.stringify(rates), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

// Why a CNB fetch failed, as a fixed set so Workers Logs can filter on it.
type CnbFailure = {
  ok: false
  message: string
  reason: 'timeout' | 'network' | 'http-status' | 'unexpected-format'
  status?: number
  error?: string
}

async function loadFromCnb(): Promise<
  { ok: true; rates: DailyRates; status: number } | CnbFailure
> {
  let upstream: Response
  try {
    upstream = await fetch(CNB_DAILY_URL, {
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    })
  } catch (cause) {
    // AbortSignal.timeout() rejects with a DOMException named TimeoutError.
    // https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/timeout_static
    const timedOut = cause instanceof Error && cause.name === 'TimeoutError'
    return {
      ok: false,
      message: 'CNB is unreachable',
      reason: timedOut ? 'timeout' : 'network',
      error: describe(cause),
    }
  }
  if (!upstream.ok) {
    return {
      ok: false,
      message: `CNB responded with ${upstream.status}`,
      reason: 'http-status',
      status: upstream.status,
    }
  }
  try {
    return {
      ok: true,
      rates: parseDailyRates(await upstream.text()),
      status: upstream.status,
    }
  } catch (cause) {
    // An error or firewall page instead of the rates file.
    return {
      ok: false,
      message: 'CNB returned an unexpected format',
      reason: 'unexpected-format',
      status: upstream.status,
      error: describe(cause),
    }
  }
}

function describe(cause: unknown): string {
  return cause instanceof Error
    ? `${cause.name}: ${cause.message}`
    : String(cause)
}

export default {
  async fetch(request, _env, ctx): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname !== '/api/rates') {
      return error(404, 'Not found')
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return error(405, 'Method not allowed', { Allow: 'GET, HEAD' })
    }

    // Fixed keys, query strings ignored, so callers cannot bypass or pollute
    // the cache. The Cache API has no stale-if-error, so the last good rates
    // are kept under a key of their own. Cache entries survive a deploy, so a
    // change of response format needs new key names.
    // https://developers.cloudflare.com/workers/runtime-apis/cache/
    const freshKey = new Request(`${url.origin}/api/rates/json`)
    const lastGoodKey = new Request(`${url.origin}/api/rates/last-good`)
    const cache = caches.default
    let response = await cache.match(freshKey)

    if (!response) {
      // One structured log line per CNB call, so an outage shows when it
      // started, how long CNB took and why it failed. Objects passed to
      // console.* become filterable fields in Workers Logs.
      // https://developers.cloudflare.com/workers/observability/logs/workers-logs/
      const startedAt = new Date()
      const result = await loadFromCnb()
      const cnbCall = {
        event: 'cnb-fetch',
        startedAt: startedAt.toISOString(),
        durationMs: Date.now() - startedAt.getTime(),
        colo: request.cf?.colo,
      }
      if (result.ok) {
        console.log({ ...cnbCall, outcome: 'ok', status: result.status })
        response = json(result.rates, `public, max-age=${CACHE_SECONDS}`)
        ctx.waitUntil(
          Promise.all([
            cache.put(freshKey, response.clone()),
            cache.put(
              lastGoodKey,
              json(result.rates, `max-age=${LAST_GOOD_SECONDS}`),
            ),
          ]),
        )
      } else {
        const lastGood = await cache.match(lastGoodKey)
        const { ok: _ok, ...failure } = result
        console.error({
          ...cnbCall,
          outcome: 'failed',
          ...failure,
          served: lastGood ? 'last-good' : '502',
        })
        if (!lastGood) return error(502, result.message)
        // CNB is down: serve the last good rates. The app shows their fixing
        // date, and no-store makes the next request try CNB again.
        response = new Response(lastGood.body, {
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        })
      }
    }

    if (request.method === 'HEAD') {
      return new Response(null, { headers: response.headers })
    }
    return response
  },
} satisfies ExportedHandler<Env>
