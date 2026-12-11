import { queryOptions } from '@tanstack/react-query'
import type { DailyRates } from './parse'

/**
 * The Worker answered with an error status. 502 means it could not get the
 * rates from CNB (worker/index.ts); any other status is a fault of our own.
 */
export class RatesRequestError extends Error {
  readonly status: number

  constructor(status: number) {
    super(`Rates request failed (${status})`)
    this.name = 'RatesRequestError'
    this.status = status
  }

  get cnbUnavailable(): boolean {
    return this.status === 502
  }
}

/** Loads the CNB rates from the same-origin Worker (cnb.cz has no CORS). */
export async function fetchRates(signal?: AbortSignal): Promise<DailyRates> {
  const response = await fetch('/api/rates', { signal })
  // fetch only rejects on network errors; a 4xx/5xx must fail the query too.
  if (!response.ok) throw new RatesRequestError(response.status)
  // The Worker built this JSON with parseDailyRates, so it is DailyRates by
  // construction: one parser, at the boundary with CNB (docs/decisions/0007).
  const rates: DailyRates = await response.json()
  return rates
}

// CNB fixes rates once per working day (~14:30 Prague time), so the defaults
// (stale at once, three retries) do not fit. After 30 minutes a refocused tab
// refetches, which picks up a new fixing soon after it is published.
// https://tanstack.com/query/latest/docs/framework/react/guides/important-defaults
export const ratesQuery = queryOptions({
  queryKey: ['rates'],
  queryFn: ({ signal }) => fetchRates(signal),
  staleTime: 30 * 60 * 1000,
  retry: 1,
})
