/**
 * The currencies a page can scope itself to, plus the tab model that picks one.
 *
 * Amounts in different currencies are never summed, so every page that shows a
 * total is scoped to one currency at a time. This is the shared version of the
 * `presentCurrencies` / override / items block those pages used to each carry.
 *
 * Two sources, in this order:
 *
 * - `holdings` — what the user actually has, ordered by how many accounts use
 *   it. Pass VALUED accounts (see `useValuedAccounts`): crypto is already folded
 *   into USD there, so a BTC wallet feeds the USD tab and no BTC tab exists. An
 *   unpriced coin (feed down) keeps its own bucket and therefore its own tab —
 *   that is the intended degradation, not a bug.
 *
 * - `denominated` — currencies the user explicitly chose for something that is
 *   not an account: a BTC goal, a VES budget, an income envelope. Appended even
 *   with no matching holding, because otherwise a BTC budget would become
 *   unreachable the moment its backing accounts are valued into USD.
 */
export function useCurrencyTabs(
  holdings: MaybeRefOrGetter<{ currency: string, archived?: boolean }[]>,
  denominated?: MaybeRefOrGetter<{ currency: string }[]>,
) {
  const currencies = computed(() => {
    const counts = new Map<string, number>()
    for (const h of toValue(holdings)) {
      if (h.archived) continue
      counts.set(h.currency, (counts.get(h.currency) ?? 0) + 1)
    }
    const ordered = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c)
    for (const d of toValue(denominated) ?? []) {
      if (!ordered.includes(d.currency)) ordered.push(d.currency)
    }
    return ordered
  })

  // The override is dropped whenever it stops being present — a currency can
  // disappear when its last account is archived, or when a coin the feed was
  // failing to price starts converting into USD again.
  const override = ref<string>()
  const currency = computed({
    get: () => (override.value && currencies.value.includes(override.value)
      ? override.value
      : currencies.value[0] ?? 'USD'),
    set: (value: string) => { override.value = value },
  })

  const items = computed(() => currencies.value.map(c => ({ label: c, value: c })))

  return { currencies, currency, items }
}
