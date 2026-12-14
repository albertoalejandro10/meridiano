import { pricedCurrencies } from '~~/shared/currencies'

// Spot USD prices for every coin in the currency catalog. Same shape and
// failure model as the VES rates in server/utils/rates.ts: cached for a few
// minutes, and THROWS on failure — Nitro never caches a thrown error, so a down
// API is retried on the next request instead of pinning a bad value.

const PRICE_TTL = 60 * 5 // seconds

export interface CryptoPrice {
  /** USD per 1 unit of the coin. */
  usd: number
  /** ISO timestamp of the fetch. */
  updatedAt: string
}

export const getCryptoPrices = defineCachedFunction(async (): Promise<Record<string, CryptoPrice>> => {
  const priced = pricedCurrencies()
  if (priced.length === 0) return {}

  // One batched call for every symbol. Binance quotes these against USDT,
  // which is the closest thing to a USD spot price without a paid feed.
  const res = await $fetch<{ symbol: string, price: string }[]>(
    'https://api.binance.com/api/v3/ticker/price',
    {
      timeout: 5000,
      retry: 0,
      query: { symbols: JSON.stringify(priced.map(c => c.feedSymbol)) },
    },
  )
  if (!Array.isArray(res)) throw new Error('Crypto prices: unexpected payload')

  const bySymbol = new Map(res.map(t => [t.symbol, Number(t.price)]))
  const updatedAt = new Date().toISOString()
  const prices: Record<string, CryptoPrice> = {}
  for (const { code, feedSymbol } of priced) {
    const usd = bySymbol.get(feedSymbol)
    // Skip a coin the exchange didn't quote rather than valuing it at zero —
    // an unpriced account keeps its own currency bucket downstream.
    if (Number.isFinite(usd) && usd! > 0) prices[code] = { usd: usd!, updatedAt }
  }
  if (Object.keys(prices).length === 0) throw new Error('Crypto prices: no usable quotes')

  return prices
}, { name: 'rates', getKey: () => 'crypto', maxAge: PRICE_TTL })
