import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import styled from 'styled-components'
import { ratesQuery, RatesRequestError } from '../rates/api'
import { formatFixingDate, isFixingFromToday } from '../rates/format'
import type { DailyRates } from '../rates/parse'
import { theme } from '../theme/theme'
import { Card } from './Card'
import { Converter } from './Converter'
import { Muted } from './Muted'
import { RatesTable } from './RatesTable'

const Stack = styled.div`
  display: grid;
  gap: 48px;
`

const Section = styled.section`
  display: grid;
  gap: 24px;
`

const Intro = styled.div`
  display: grid;
  gap: 8px;
`

const Heading = styled.h2`
  font-size: clamp(1.75rem, 5vw, 2.25rem);
  line-height: 1.15;
  letter-spacing: -0.02em;
`

const RetryButton = styled.button`
  justify-self: start;
  min-height: 44px;
  padding: 8px 16px;
  border: 1px solid ${theme.colors.border};
  border-radius: 12px;
  color: ${theme.colors.text};
  background: ${theme.colors.bg};
`

const ErrorText = styled.div`
  display: grid;
  gap: 4px;
`

/** What went wrong, in words a visitor can act on. */
function describeFailure(error: Error): { title: string; detail: string } {
  if (error instanceof RatesRequestError) {
    return error.cnbUnavailable
      ? {
          title: 'The Czech National Bank is not responding.',
          detail:
            'Its exchange rates cannot be loaded right now. This is usually brief; try again in a few minutes.',
        }
      : {
          title: `Koruna could not load the exchange rates (error ${error.status}).`,
          detail:
            'The problem is on our side, not yours. Try again in a moment.',
        }
  }
  // fetch rejects only when the request never got an answer.
  return {
    title: 'Koruna cannot be reached.',
    detail: 'Check your internet connection and try again.',
  }
}

/**
 * Loads the CNB rates, then shows the converter and the list of rates. Until
 * the rates are there, the converter section shows the loading or error state.
 */
export function RatesPanel() {
  const query = useQuery(ratesQuery)
  const { data } = query

  return (
    <Stack>
      <Section aria-labelledby="convert-heading">
        <Intro>
          <Heading id="convert-heading">Convert Czech koruna</Heading>
          {data && (
            <Muted>
              CNB rates of {formatFixingDate(data.date)}.
              {!isFixingFromToday(data.date) &&
                ' The latest available; CNB publishes new rates on working days around 14:30.'}
            </Muted>
          )}
        </Intro>
        <RatesBody query={query} />
      </Section>
      {data && <RatesTable rates={data.rates} />}
    </Stack>
  )
}

// Takes the query result whole: spreading it would read every field and
// defeat TanStack Query's tracked properties (fewer re-renders).
// https://tanstack.com/query/latest/docs/framework/react/guides/render-optimizations
function RatesBody({ query }: { query: UseQueryResult<DailyRates> }) {
  const { data, error, isFetching, refetch } = query
  // Data first: a failed background refetch keeps the last rates, so the
  // converter (and what the user typed) stays.
  // https://tkdodo.eu/blog/status-checks-in-react-query
  if (data) return <Converter rates={data.rates} />

  if (error) {
    const { title, detail } = describeFailure(error)
    return (
      <Card>
        <ErrorText role="alert">
          <p>{title}</p>
          <Muted>{detail}</Muted>
        </ErrorText>
        <RetryButton
          type="button"
          disabled={isFetching}
          onClick={() => void refetch()}
        >
          {isFetching ? 'Trying again…' : 'Try again'}
        </RetryButton>
      </Card>
    )
  }

  return (
    <Card>
      <Muted role="status">Loading exchange rates…</Muted>
    </Card>
  )
}
