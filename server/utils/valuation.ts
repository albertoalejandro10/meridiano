import { isCrypto } from '~~/shared/currencies'
import type { CryptoPrice } from './cryptoPrices'

// Server-side crypto→USD valuation, the counterpart to `useValuedAccounts` on
// the client. Both read the same 5-minute cached quote, so the currency tabs a
// page renders and the buckets its endpoints return can never disagree.
//
// Why here rather than in each endpoint: analytics has five cards and the AI
// digest has three more, and every one of them buckets rows by currency. Doing
// the fold per card would mean re-deriving "convert, merge into the USD row,
// but leave an unpriced coin alone" eight times.

/**
 * Today's USD price per coin, or `{}` when the feed is down. Never throws.
 *
 * That empty map is the whole degradation story: with no rate, `usdFactor`
 * returns null for every coin, nothing is folded, and each one keeps its own
 * currency bucket — exactly how the app behaved before valuation existed.
 */
export async function usdRates(): Promise<Record<string, number>> {
  const prices = await getCryptoPrices().catch(() => ({} as Record<string, CryptoPrice>))
  return Object.fromEntries(Object.entries(prices).map(([code, p]) => [code, p.usd]))
}

/**
 * Multiplier that takes an amount to USD, or null when there isn't one — VES and
 * EUR have no rate (the app stores none), and neither does an unpriced coin.
 * Callers must treat null as "leave this row in its own currency", never as 0.
 */
export function usdFactor(currency: string, rates: Record<string, number>): number | null {
  if (currency === 'USD') return 1
  return isCrypto(currency) ? rates[currency] ?? null : null
}

/**
 * Fold crypto-denominated rows into USD, summing them into the USD row that
 * shares their `key`.
 *
 * A *historical* row is valued at *today's* price — the same convention the
 * dashboard net-worth series already documents. The series therefore tracks
 * money moved in and out, not what the coin did; valuing the past properly needs
 * price history the app doesn't store.
 *
 * A row with no rate passes through untouched and keeps its own bucket. An
 * already-USD row becomes the accumulator for its key (factor 1), so a BTC row
 * merges into it rather than producing a second USD row.
 */
export function foldToUsd<T extends { currency: string }>(
  rows: T[],
  rates: Record<string, number>,
  opts: {
    /** Row identity IGNORING currency — the month, the category, … */
    key: (row: T) => string
    /** Fields scaled by the rate, then summed across merged rows. */
    money: readonly (keyof T)[]
    /** Fields summed as-is (occurrence counts and the like). */
    counts?: readonly (keyof T)[]
    /** Recompute derived ratios after merging (a savings rate, say). */
    finalize?: (row: T) => T
  },
): T[] {
  const out: T[] = []
  const byKey = new Map<string, T>()

  for (const row of rows) {
    const factor = usdFactor(row.currency, rates)
    if (factor == null) {
      out.push(row)
      continue
    }
    const scaled = { ...row, currency: 'USD' } as T
    for (const f of opts.money) (scaled as Record<keyof T, unknown>)[f] = Number(row[f]) * factor

    const existing = byKey.get(opts.key(row))
    if (!existing) {
      byKey.set(opts.key(row), scaled)
      out.push(scaled)
      continue
    }
    for (const f of opts.money) {
      (existing as Record<keyof T, unknown>)[f] = Number(existing[f]) + Number(scaled[f])
    }
    for (const f of opts.counts ?? []) {
      (existing as Record<keyof T, unknown>)[f] = Number(existing[f]) + Number(scaled[f])
    }
  }

  return opts.finalize
    ? out.map(r => (r.currency === 'USD' ? opts.finalize!(r) : r))
    : out
}
