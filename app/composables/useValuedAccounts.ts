import { isCrypto } from '~~/shared/currencies'

interface CryptoPrice { usd: number, updatedAt: string }

/**
 * The accounts list with crypto balances converted to USD.
 *
 * The app's standing rule is that amounts in different currencies are never
 * summed, because there are no FX rates. Crypto is the one deliberate
 * exception: a `BTC 0.00042` bucket in net worth says nothing, so a priced coin
 * is folded into USD before any per-currency grouping happens. Fiat is
 * untouched — VES and EUR still get their own buckets, as they always have.
 *
 * Converting *here*, upstream of the pages, is what keeps this cheap: every
 * page already groups by `currency` and sums `balance`, so those computeds go
 * on working unchanged and simply see USD where they used to see a coin.
 *
 * Degradation is the important property. A coin with no price (feed down, or a
 * ticker the exchange doesn't quote) passes through untouched and keeps its own
 * bucket — exactly the behaviour before this existed.
 */
export function useValuedAccounts() {
  const { accounts } = storeToRefs(useAccountsStore())

  // Separate from the accounts fetch on purpose: an external API must never
  // sit between the user and their account list.
  const { data: prices } = useFetch<Record<string, CryptoPrice>>('/api/v1/rates/crypto', {
    key: 'rates:crypto',
    default: () => ({}),
  })

  const valued = computed(() => accounts.value.map((account) => {
    const price = isCrypto(account.currency) ? prices.value?.[account.currency] : undefined
    // `source` is the untouched account. Anything that ACTS on an account —
    // edit, reconcile, sell, delete — must use it: a BTC account is edited as
    // BTC, never as the USD shadow this view puts in front of it.
    const base = {
      nativeCurrency: account.currency,
      nativeBalance: account.balance,
      source: account,
    }
    if (!price) return { ...account, ...base, valued: false, valuedAt: null }
    return {
      ...account,
      ...base,
      currency: 'USD',
      balance: account.balance * price.usd,
      valued: true,
      // Per-account so a single account's page can date its own figure; the
      // page-level note below reduces these to the oldest one.
      valuedAt: price.updatedAt,
    }
  }))

  // Oldest quote backing any converted balance — what the "valued at spot"
  // note reports.
  const pricedAt = computed(() => {
    const stamps = valued.value
      .filter(a => !a.archived && a.valuedAt)
      .map(a => a.valuedAt!)
    return stamps.length ? stamps.sort()[0]! : null
  })

  /**
   * An amount expressed in USD, or null when it can't be — VES and EUR have no
   * rate, and neither does an unpriced coin. Callers that sum must drop nulls
   * rather than treat them as zero.
   */
  function toUsd(amount: number, currency: string): number | null {
    if (currency === 'USD') return amount
    const price = isCrypto(currency) ? prices.value?.[currency] : undefined
    return price ? amount * price.usd : null
  }

  return { accounts: valued, pricedAt, toUsd }
}
