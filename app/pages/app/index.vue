<script setup lang="ts">
definePageMeta({ layout: 'dashboard' })

const { t } = useI18n()
const { formatMoney, formatMoneyByCurrency, formatFullDate, formatRelativeTime } = useLocaleFormat()
const { categoryLabel } = useCategoryLabel()

useSeoMeta({ title: () => t('dashboard.title') })

const accountsStore = useAccountsStore()
const transactionsStore = useTransactionsStore()
// Crypto balances arrive already converted to USD, so every per-currency
// computed below groups and sums as it always has. Fiat is untouched.
const { accounts, pricedAt, toUsd } = useValuedAccounts()
const { data: txData } = storeToRefs(transactionsStore)
const { firstName } = storeToRefs(useSessionStore())

// Classify accounts by their type's group (asset vs liability).
const assets = computed(() => accounts.value.filter(a => !a.archived && accountGroup(a.type) === 'asset'))
const debts = computed(() => accounts.value.filter(a => !a.archived && accountGroup(a.type) === 'liability'))

const tab = ref('assets')
const tabItems = computed(() => [
  { label: t('dashboard.tabs.assets'), value: 'assets' },
  { label: t('dashboard.tabs.debts'), value: 'debts' },
  { label: t('dashboard.tabs.all'), value: 'all' },
])

// The active tab decides which account types the "New account" modal offers.
const newAccountGroup = computed<'asset' | 'liability' | 'all'>(() =>
  tab.value === 'assets' ? 'asset' : tab.value === 'debts' ? 'liability' : 'all',
)
const newAccountLabel = computed(() =>
  tab.value === 'assets' ? t('accounts.modal.newAsset') : tab.value === 'debts' ? t('accounts.modal.newDebt') : t('accounts.modal.newAccount'),
)

const sidePanelItems = computed(() => {
  if (tab.value === 'assets') return assets.value
  if (tab.value === 'debts') return debts.value
  return accounts.value.filter(a => !a.archived)
})

// Group the current tab's accounts by type (e.g. all Investments together) so each
// type collapses into one row, with per-currency subtotals. Order follows the catalog.
const sidePanelGroups = computed(() =>
  accountTypeOptions('all')
    .map((option) => {
      const grouped = sidePanelItems.value.filter(a => a.type === option.value)
      return {
        type: option.value,
        label: t(option.labelKey),
        icon: option.icon,
        liability: accountGroup(option.value) === 'liability',
        accounts: grouped,
        subtotal: formatMoneyByCurrency(sumByCurrency(grouped, a => a.balance)),
      }
    })
    .filter(group => group.accounts.length > 0),
)

// Amounts in different currencies are never summed — the hero number and chart
// are scoped to one currency at a time (defaulting to the most-used one).
// `accounts` is already valued, so crypto feeds the USD tab.
const { currencies: presentCurrencies, currency, items: currencyItems } = useCurrencyTabs(accounts)

// Net worth (per currency) = assets − liabilities; liability balances are
// positive amounts owed.
function netWorthOf(cur: string) {
  return accounts.value
    .filter(a => !a.archived && a.currency === cur)
    .reduce((sum, a) => sum + (accountGroup(a.type) === 'liability' ? -a.balance : a.balance), 0)
}
const netWorth = computed(() => netWorthOf(currency.value))
const otherNetWorths = computed(() =>
  presentCurrencies.value
    .filter(c => c !== currency.value)
    .map(c => formatMoney(netWorthOf(c), c))
    .join(' · '),
)

// The allocation card compares proportions, so it only makes sense within one
// currency. Negative balances (overdrafts) hold no share of the allocation.
const allocationAssets = computed(() => assets.value.filter(a => a.currency === currency.value))
const totalAssets = computed(() => allocationAssets.value.reduce((sum, a) => sum + Math.max(a.balance, 0), 0))

// Color each asset by allocation rank — the same palette slots as the analytics
// charts, with everything past the 8th sharing the gray "other" slot — and sort
// by size so the stacked bar reads largest-first.
const allocationRows = computed(() =>
  [...allocationAssets.value]
    .sort((a, b) => b.balance - a.balance)
    .map((account, i) => ({
      account,
      color: chartColors[i] ?? chartOtherColor,
      share: percentOf(Math.max(account.balance, 0), totalAssets.value),
    })),
)

// Walk loaded transactions backwards from today's value to build a daily series
// (last 30 days, limited to the fetched page). For the net-worth series INCOME
// always raises net worth (on a liability it pays debt down); for a single
// liability account the sign flips, since its value is the amount owed.
function buildSeries(currentValue: number, opts: { accountId?: string, currency?: string, liability?: boolean } = {}) {
  const direction = opts.liability ? -1 : 1
  const txs = txData.value.items
    .flatMap((t) => {
      if (opts.accountId && t.accountId !== opts.accountId) return []
      let amount = Number(t.amount)
      if (opts.currency) {
        // A crypto leg is converted at today's spot, the same price that valued
        // the starting point — so the line is a constant-price series: it tracks
        // money moved in and out, not what the coin did. Currencies with no rate
        // (VES, EUR, an unpriced coin) drop out, as they always have.
        const converted = opts.currency === 'USD'
          ? toUsd(amount, t.currency)
          : (t.currency === opts.currency ? amount : null)
        if (converted === null) return []
        amount = converted
      }
      return [{
        date: parseDate(t.date),
        signed: (t.type === 'INCOME' ? 1 : -1) * direction * amount,
      }]
    })
    .sort((a, b) => b.date.getTime() - a.date.getTime())

  const days = lastNDays(30)
  const series: { date: Date, value: number }[] = []
  let value = currentValue
  let txIndex = 0

  for (let i = days.length - 1; i >= 0; i--) {
    const day = days[i]!
    series.unshift({ date: day, value })
    while (txIndex < txs.length && txs[txIndex]!.date >= day) {
      value -= txs[txIndex]!.signed
      txIndex++
    }
  }
  return series
}

const netWorthSeries = computed(() => buildSeries(netWorth.value, { currency: currency.value }))

// Scoped to one account, so it stays in that account's OWN currency: the
// transactions it walks back are native, and so is the value it starts from.
function accountSeries(account: { id: string, nativeBalance: number, type: string }) {
  return buildSeries(account.nativeBalance, {
    accountId: account.id,
    liability: accountGroup(account.type) === 'liability',
  })
}

// Pinned footer banner surfacing the newest entry — the store's base page is
// already ordered (date desc, createdAt desc), so the newest one is items[0].
// Grouped first, so a transfer reads as one operation instead of whichever of
// its legs (or its fee row) happens to sort first.
const lastTransaction = computed(() => groupTransactionRows(txData.value.items)[0])
const lastTransactionBanner = computed(() => {
  const tx = lastTransaction.value
  if (!tx) return undefined
  const name = tx.transferId
    ? t('transactions.transfer')
    : (tx.description || categoryLabel(tx.category) || (tx.type === 'INCOME' ? t('transactions.income') : t('transactions.expense')))
  const where = tx.transferId
    ? (tx.type === 'EXPENSE' ? `${tx.account?.name} → ${tx.transferAccount}` : `${tx.transferAccount} → ${tx.account?.name}`)
    : tx.account?.name
  const amountLabel = tx.transferPair
    ? transferPairAmount(tx, formatMoney)
    : (tx.type === 'INCOME' ? '+' : '−') + formatMoney(Number(tx.amount), tx.currency)
  return {
    icon: tx.transferId
      ? 'i-lucide-arrow-left-right'
      : (tx.type === 'INCOME' ? 'i-lucide-arrow-down-left' : 'i-lucide-arrow-up-right'),
    title: `${t('dashboard.lastTransaction')}: ${name} · ${amountLabel} · ${where} · ${formatFullDate(tx.date)}`,
  }
})

const breadcrumbItems = useBreadcrumbs()
</script>

<template>
  <UDashboardPanel id="home">
    <template #body>
      <UBreadcrumb :items="breadcrumbItems" class="mb-4" />

      <div class="flex gap-6">
        <div class="w-80 shrink-0 space-y-4">
          <UTabs v-model="tab" :items="tabItems" size="sm" />

          <UButton
            :label="newAccountLabel"
            icon="i-lucide-plus"
            variant="soft"
            block
            @click="accountsStore.openCreate({ group: newAccountGroup })"
          />

          <div class="space-y-2">
            <UCollapsible
              v-for="group in sidePanelGroups"
              :key="group.type"
              class="border border-default rounded-lg"
            >
              <template #default="{ open }">
                <button class="flex items-center justify-between w-full gap-2 p-3 text-left">
                  <span class="flex items-center gap-2 min-w-0">
                    <UIcon :name="group.icon" class="size-4 shrink-0 text-muted" />
                    <span class="text-sm font-medium truncate">{{ group.label }}</span>
                    <UBadge :label="String(group.accounts.length)" color="neutral" variant="subtle" size="sm" />
                  </span>
                  <span class="flex items-center gap-2 shrink-0">
                    <span class="text-sm font-semibold" :class="group.liability ? 'text-error' : ''">
                      {{ group.subtotal }}
                    </span>
                    <UIcon
                      name="i-lucide-chevron-down"
                      class="size-4 text-muted transition-transform"
                      :class="open ? 'rotate-180' : ''"
                    />
                  </span>
                </button>
              </template>

              <template #content>
                <div class="px-3 pb-3 space-y-2">
                  <div
                    v-for="account in group.accounts"
                    :key="account.id"
                    class="border-t border-default pt-2 first:border-t-0 first:pt-0"
                  >
                    <div class="flex items-center justify-between gap-2">
                      <NuxtLink :to="`/app/accounts/${account.id}`" class="text-sm truncate hover:underline">
                        {{ account.name }}
                      </NuxtLink>
                      <div class="flex items-center gap-1 shrink-0">
                        <span class="text-sm font-medium" :class="group.liability || account.balance < 0 ? 'text-error' : ''">
                          {{ formatMoney(account.balance, account.currency) }}
                          <!-- A converted balance still shows what you hold. -->
                          <span v-if="account.valued" class="font-normal text-muted">
                            · {{ formatMoney(account.nativeBalance, account.nativeCurrency) }}
                          </span>
                        </span>
                        <UButton
                          v-if="isFixedValueAsset(account.type)"
                          icon="i-lucide-tag"
                          color="neutral"
                          variant="ghost"
                          size="xs"
                          :aria-label="$t('accounts.sellNamed', { name: account.name })"
                          @click="accountsStore.openSell(account.source)"
                        />
                        <UButton
                          icon="i-lucide-trash-2"
                          color="error"
                          variant="ghost"
                          size="xs"
                          :aria-label="$t('accounts.deleteNamed', { name: account.name })"
                          @click="accountsStore.confirmDelete(account.source)"
                        />
                      </div>
                    </div>
                    <!-- Fixed-value possessions (vehicles, other assets) hold a static worth, so no trend chart. -->
                    <ChartSparkline v-if="!isFixedValueAsset(account.type)" :data="accountSeries(account)" />
                  </div>
                  <UButton
                    :label="$t('dashboard.addType', { type: group.label.toLowerCase() })"
                    icon="i-lucide-plus"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    block
                    class="mt-1"
                    @click="accountsStore.openCreate({ group: newAccountGroup, type: group.type })"
                  />
                </div>
              </template>
            </UCollapsible>

            <p v-if="!sidePanelGroups.length" class="text-sm text-muted text-center py-6">
              {{ $t('dashboard.nothingHere') }}
            </p>
          </div>
        </div>

        <div class="flex-1 min-w-0 space-y-6">
          <div class="flex items-start justify-between gap-4">
            <div>
              <h1 class="text-xl font-semibold">
                {{ $t('dashboard.welcome', { name: firstName }) }}
              </h1>
              <p class="text-sm text-muted">
                {{ $t('dashboard.subtitle') }}
              </p>
            </div>
            <UButton :label="$t('common.new')" icon="i-lucide-plus" @click="transactionsStore.openCreate()" />
          </div>

          <UPageCard variant="subtle">
            <div class="flex items-start justify-between gap-4 mb-4">
              <div class="space-y-1">
                <p class="text-sm text-muted">
                  {{ $t('dashboard.netWorth') }}
                </p>
                <p class="text-3xl font-semibold" :class="netWorth < 0 ? 'text-error' : ''">
                  {{ formatMoney(netWorth, currency) }}
                </p>
                <p v-if="otherNetWorths" class="text-xs text-muted">
                  {{ $t('dashboard.also') }}: {{ otherNetWorths }}
                </p>
                <!-- A USD total that absorbed crypto is a market valuation, not
                     settled cash — say so, and say how fresh the price is. -->
                <p v-if="pricedAt && currency === 'USD'" class="text-xs text-muted">
                  {{ $t('accounts.valuedAtSpot', { when: formatRelativeTime(pricedAt) }) }}
                </p>
              </div>
              <UTabs
                v-if="currencyItems.length > 1"
                v-model="currency"
                :items="currencyItems"
                size="xs"
              />
            </div>
            <ChartNetWorth :data="netWorthSeries" :currency="currency" />
          </UPageCard>

          <UPageCard :title="currencyItems.length > 1 ? `${$t('dashboard.assets')} (${currency})` : $t('dashboard.assets')" variant="subtle">
            <template v-if="allocationRows.length">
              <!-- One stacked bar: every asset's share of the total, in its color -->
              <div class="flex h-3 w-full overflow-hidden rounded-full bg-elevated mb-2">
                <div
                  v-for="row in allocationRows"
                  :key="row.account.id"
                  class="h-full"
                  :style="{ width: `${row.share}%`, backgroundColor: row.color }"
                />
              </div>
              <div class="divide-y divide-default">
                <div
                  v-for="{ account, color, share } in allocationRows"
                  :key="account.id"
                  class="flex items-center justify-between gap-4 py-3"
                >
                  <div class="flex items-center gap-3 min-w-0">
                    <span class="size-2.5 rounded-full shrink-0" :style="{ backgroundColor: color }" />
                    <UIcon :name="accountTypeIcon(account.type)" class="size-5 shrink-0 text-muted" />
                    <div class="min-w-0">
                      <p class="text-sm font-medium truncate">
                        {{ account.name }}
                      </p>
                      <p class="text-xs text-muted">
                        {{ $t(accountTypeLabelKey(account.type)) }}
                      </p>
                    </div>
                  </div>
                  <div class="flex items-center gap-4 shrink-0">
                    <div class="w-24 hidden sm:block h-1.5 rounded-full bg-elevated overflow-hidden">
                      <div class="h-full rounded-full" :style="{ width: `${share}%`, backgroundColor: color }" />
                    </div>
                    <span class="text-xs text-muted w-10 text-right hidden sm:block">
                      {{ formatPercent(Math.max(account.balance, 0), totalAssets) }}
                    </span>
                    <span class="text-sm font-semibold w-28 text-right">
                      {{ formatMoney(account.balance, account.currency) }}
                    </span>
                  </div>
                </div>
              </div>
            </template>
            <p v-else class="text-sm text-muted">
              {{ $t('dashboard.noAssets') }}
            </p>
          </UPageCard>
        </div>
      </div>
    </template>

    <!-- Pinned below the scrollable body, so it's always visible. Clicking it
         opens the full transactions list. -->
    <template #footer>
      <UBanner
        v-if="lastTransactionBanner"
        :icon="lastTransactionBanner.icon"
        :title="lastTransactionBanner.title"
        to="/app/transactions"
      />
    </template>
  </UDashboardPanel>
</template>
