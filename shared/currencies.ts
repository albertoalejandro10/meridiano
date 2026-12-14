// Catalog of every currency the app can denominate an account in — fiat and
// crypto. Lives in `shared/` because both sides need it: the client formats and
// steps inputs by a currency's decimals, the server rounds writes to them
// (`toAmount` in server/utils/serialize.ts).
//
// Codes and metadata only. Unlike the account-type catalog there are NO per-code
// i18n labels: a currency renders as its own ticker or symbol (see
// `useCurrencyOptions` and `currencySymbol`), so a new code needs no locale work.
//
// Adding a currency means updating THREE places:
//   1. the list below (fiat or crypto)
//   2. `currencyMeta` here
//   3. the `currency` pg enum in server/db/schema.ts, then `npx nuxt db generate`
//
// The pg enum is append-only in practice: removing a value forces Postgres to
// recreate the type across every currency column, and the recreation's `USING`
// cast rejects any surviving row still holding the value. Migration 0025 is the
// worked recipe (it retired the USD-pegged stablecoins).

export const fiatCurrencies = ['USD', 'VES', 'EUR'] as const
// Only coins whose value actually moves. USD-pegged stablecoins (USDT, USDC,
// DAI, USD1) were removed deliberately: being $1 by construction, a separate
// code bought nothing and made every stablecoin↔USD transfer look like an FX
// conversion the user had to reconcile by hand. Those accounts are plain USD
// now, with the exchange in the account name.
export const cryptoCurrencies = ['BTC', 'ETH', 'SOL', 'BNB'] as const

export type FiatCurrency = (typeof fiatCurrencies)[number]
export type CryptoCurrency = (typeof cryptoCurrencies)[number]

export interface CurrencyMeta {
  kind: 'fiat' | 'crypto'
  /** Decimal places a stored amount is rounded to, and the input's step. */
  decimals: number
  /** Prefix used by formatMoney; falls back to the code when absent. */
  symbol?: string
  /** Binance spot symbol for coins that need a live price, e.g. 'BTCUSDT'. */
  feedSymbol?: string
}

export const currencyMeta = {
  USD: { kind: 'fiat', decimals: 2, symbol: '$' },
  VES: { kind: 'fiat', decimals: 2, symbol: 'Bs.' },
  EUR: { kind: 'fiat', decimals: 2, symbol: '€' },

  // 8 decimals (satoshi precision) and a live price.
  BTC: { kind: 'crypto', decimals: 8, feedSymbol: 'BTCUSDT' },
  ETH: { kind: 'crypto', decimals: 8, feedSymbol: 'ETHUSDT' },
  SOL: { kind: 'crypto', decimals: 8, feedSymbol: 'SOLUSDT' },
  BNB: { kind: 'crypto', decimals: 8, feedSymbol: 'BNBUSDT' },
} as const satisfies Record<FiatCurrency | CryptoCurrency, CurrencyMeta>

/**
 * Decimal places for a currency. Unknown codes fall back to 2 — the money
 * columns predate crypto, so 2 is what every existing row was written at.
 */
export function currencyDecimals(currency?: string | null): number {
  return (currencyMeta as Record<string, CurrencyMeta>)[currency ?? '']?.decimals ?? 2
}

/**
 * Smallest amount a currency can represent — 0.01 for fiat, 1e-8 for BTC.
 * Anything below it rounds away to zero on write, so it's the threshold for
 * "is this difference even worth recording" (see the reconcile handler).
 */
export function currencyEpsilon(currency?: string | null): number {
  return 10 ** -currencyDecimals(currency)
}

export function isCrypto(currency?: string | null): boolean {
  return (currencyMeta as Record<string, CurrencyMeta>)[currency ?? '']?.kind === 'crypto'
}

/** Every coin that needs a live price, paired with its Binance spot symbol. */
export function pricedCurrencies(): { code: string, feedSymbol: string }[] {
  // Widened on purpose: `as const satisfies` narrows each entry to its own
  // literal type, which Object.entries can't discriminate over.
  return Object.entries(currencyMeta as Record<string, CurrencyMeta>)
    .filter(([, meta]) => meta.feedSymbol != null)
    .map(([code, meta]) => ({ code, feedSymbol: meta.feedSymbol! }))
}
