import { currencyDecimals } from '~~/shared/currencies'

// Drizzle's pg `numeric` columns are strings in and out. Format a JS number for
// our numeric(24, 8) money columns (amount/balance/target), rounded to the
// currency's own precision: 2 for fiat and stablecoins, 8 for volatile crypto.
//
// `currency` is required on purpose — a defaulted parameter would let a call
// site silently round 0.00042 BTC to 0.00. Pass the currency of the account (or
// row) the amount belongs to; on a cross-currency transfer that differs per leg.
export function toAmount(value: number, currency: string): string {
  return value.toFixed(currencyDecimals(currency))
}

// FX-rate variant for numeric(14, 4) columns (VES per USD needs sub-cent precision).
export function toRate(value: number): string {
  return value.toFixed(4)
}

// Fractional item quantities ("1.5 kg") for numeric(10, 3) columns.
export function toQty(value: number): string {
  return value.toFixed(3)
}

// Drizzle's pg `date` columns use string mode ('yyyy-MM-dd', daily precision).
// `z.coerce.date()` parses a 'yyyy-MM-dd' input as UTC midnight, so we format the
// date part in UTC to round-trip without a timezone-induced off-by-one day.
// (This matches the previous Prisma `@db.Date` behaviour.)
export function toDateStr(value: Date): string {
  return value.toISOString().slice(0, 10)
}
