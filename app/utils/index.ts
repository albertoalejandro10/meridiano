import { type CurrencyMeta, currencyDecimals, currencyEpsilon, currencyMeta } from '~~/shared/currencies'

export * from './dates'

// Re-exported so components get them auto-imported like every other ~/utils
// helper — `shared/` is not part of Nuxt's auto-import scan.
export { currencyDecimals, currencyEpsilon, isCrypto } from '~~/shared/currencies'

function metaOf(currency?: string | null): CurrencyMeta | undefined {
  return (currencyMeta as Record<string, CurrencyMeta>)[currency ?? '']
}

export function formatMoney(amount: number, currency: string, locale = 'en-US') {
  // Always at least 2 decimals so fiat reads as money ("1.50", never "1.5"),
  // and up to the currency's own precision so a crypto amount isn't rounded
  // away — Intl drops the trailing zeros between the two, so 0.00042000 BTC
  // renders "0.00042" while 1.5 BTC still renders "1.50".
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: Math.max(2, currencyDecimals(currency)),
  }).format(amount)
  return `${currencySymbol(currency)} ${formatted}`
}

// Crypto has no currency symbol, so the ticker itself is the prefix ("BTC 0.5").
export function currencySymbol(currency?: string | null) {
  return metaOf(currency)?.symbol ?? currency ?? '$'
}

/**
 * `step` for a `type="number"` amount input. Browsers *reject* a value that
 * isn't a multiple of the step, so a BTC field left at "0.01" would refuse
 * 0.0005 — every input bound to an account-denominated amount needs this.
 */
export function amountStep(currency?: string | null): string {
  return currencyEpsilon(currency).toFixed(currencyDecimals(currency))
}

/** Client-side mirror of the server's `toAmount` rounding, as a number. */
export function roundToCurrency(value: number, currency?: string | null): number {
  return Number(value.toFixed(currencyDecimals(currency)))
}

export function formatPercent(value: number, total: number) {
  if (total <= 0) return '0%'
  return `${((value / total) * 100).toFixed(0)}%`
}

// There are no FX rates in the app, so amounts in different currencies are never
// added together — totals are always reported per currency.
export function sumByCurrency<T extends { currency: string }>(
  items: T[],
  value: (item: T) => number,
): { currency: string, total: number }[] {
  const totals = new Map<string, number>()
  for (const item of items) {
    totals.set(item.currency, (totals.get(item.currency) ?? 0) + value(item))
  }
  return [...totals].map(([currency, total]) => ({ currency, total }))
}

/** "$ 1,200.00 · Bs. 3,000.00" — compact display for per-currency totals */
export function formatMoneyByCurrency(totals: { currency: string, total: number }[], locale?: string) {
  return totals.map(t => formatMoney(t.total, t.currency, locale)).join(' · ')
}

export function percentOf(value: number, total: number) {
  return total > 0 ? (value / total) * 100 : 0
}
