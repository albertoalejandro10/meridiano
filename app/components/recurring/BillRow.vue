<script setup lang="ts">
import type { RecurringTemplate } from '~/stores/recurring'
import type { BillMonthStatus } from '~/utils/recurring'

const props = defineProps<{
  bill: RecurringTemplate
  status: BillMonthStatus
  month: string
}>()

const { t, locale } = useI18n()
const { formatMoney, formatFullDate, formatMonth } = useLocaleFormat()
const { categoryLabel } = useCategoryLabel()
const recurringStore = useRecurringStore()

const currency = computed(() => props.bill.account.currency)
const canPay = computed(() => props.bill.enabled && !props.bill.account.archived)

// Price history: the last six paid months, each with its change vs the paid
// month before it — the "how fast is this bill moving" view VES needs.
const HISTORY_LENGTH = 6
const history = computed(() => {
  const totals = billMonthTotals(props.bill.payments)
  return totals.slice(0, HISTORY_LENGTH).map((entry, i) => ({
    ...entry,
    change: relativeChange(entry.amount, totals[i + 1]?.amount),
  }))
})
const showHistory = ref(false)

const percentFormat = computed(() => new Intl.NumberFormat(NUMBER_LOCALES[locale.value], {
  style: 'percent',
  maximumFractionDigits: 0,
  signDisplay: 'exceptZero',
}))

// Under half a percent reads as "no change" — not worth a badge.
function changeBadge(change: number | null) {
  if (change == null || Math.abs(change) < 0.005) return null
  // A pricier expense is the bad direction; for income it's the good one.
  const worse = props.bill.type === 'EXPENSE' ? change > 0 : change < 0
  return {
    label: percentFormat.value.format(change),
    color: worse ? 'warning' as const : 'success' as const,
    icon: change > 0 ? 'i-lucide-trending-up' : 'i-lucide-trending-down',
  }
}

const currentBadge = computed(() => changeBadge(props.status.changePct))

const menu = computed(() => {
  const { bill, status, month } = props
  const actions = []
  if (canPay.value) {
    // A second payment in one month is a split bill (paid in parts) — both
    // ways of adding one stay available once the month is paid.
    if (status.paid) actions.push({ label: t('recurring.payAgain'), icon: 'i-lucide-plus', onSelect: () => recurringStore.pay(bill, month) })
    actions.push({ label: t('recurring.link.action'), icon: 'i-lucide-link', onSelect: () => recurringStore.openLink(bill, month) })
  }
  if (status.paymentsInMonth.length === 1) {
    const payment = status.paymentsInMonth[0]!
    actions.push({ label: t('recurring.unlink'), icon: 'i-lucide-unlink', onSelect: () => recurringStore.unlinkPayment(payment, bill) })
  }
  return [actions, [
    { label: t('common.edit'), icon: 'i-lucide-pencil', onSelect: () => recurringStore.openEdit(bill) },
    {
      label: bill.enabled ? t('recurring.pause') : t('recurring.resume'),
      icon: bill.enabled ? 'i-lucide-pause' : 'i-lucide-play',
      onSelect: () => recurringStore.updateRecurring(bill.id, { enabled: !bill.enabled }).catch(() => {}),
    },
  ], [
    { label: t('common.delete'), icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => recurringStore.confirmDelete(bill) },
  ]].filter(group => group.length)
})
</script>

<template>
  <div class="px-4 py-3">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex min-w-0 items-center gap-3">
        <UIcon
          :name="status.paid ? 'i-lucide-circle-check' : 'i-lucide-circle-dashed'"
          class="size-5 shrink-0"
          :class="status.paid ? 'text-success' : 'text-dimmed'"
        />
        <div class="min-w-0 space-y-0.5">
          <div class="flex items-center gap-2">
            <p class="truncate text-sm font-medium">
              {{ bill.description }}
            </p>
            <UBadge v-if="bill.type === 'INCOME'" :label="$t('transactions.income')" color="success" variant="subtle" size="sm" />
            <UBadge v-if="bill.account.archived" :label="$t('recurring.archivedAccount')" color="neutral" variant="subtle" size="sm" />
          </div>
          <p class="truncate text-xs text-muted">
            <template v-if="status.paid">
              {{ $t('recurring.paidOn', { date: formatFullDate(status.paymentsInMonth[0]!.date) }) }}
              <template v-if="status.paymentsInMonth.length > 1">
                · {{ $t('recurring.payments', { count: status.paymentsInMonth.length }, status.paymentsInMonth.length) }}
              </template>
              ·
            </template>
            {{ bill.account.name }}
            <template v-if="bill.category">
              · {{ categoryLabel(bill.category) }}
            </template>
          </p>
        </div>
      </div>

      <div class="flex items-center gap-2">
        <UBadge v-if="currentBadge" :label="currentBadge.label" :icon="currentBadge.icon" :color="currentBadge.color" variant="subtle" size="sm" />

        <div class="text-right">
          <p v-if="status.paid" class="text-sm font-medium tabular-nums">
            {{ formatMoney(status.paidAmount, currency) }}
          </p>
          <template v-else>
            <p class="text-sm tabular-nums" :class="status.expected == null ? 'text-dimmed' : ''">
              {{ status.expected != null ? `~${formatMoney(status.expected, currency)}` : $t('recurring.noAmount') }}
            </p>
            <p v-if="status.previous" class="text-xs text-muted">
              {{ $t('recurring.lastMonth', { month: formatMonth(status.previous.month) }) }}
            </p>
          </template>
        </div>

        <UButton
          v-if="!status.paid && canPay"
          :label="$t('recurring.pay')"
          icon="i-lucide-wallet"
          size="sm"
          @click="recurringStore.pay(bill, month)"
        />

        <UButton
          v-if="history.length"
          :icon="showHistory ? 'i-lucide-chevron-up' : 'i-lucide-history'"
          color="neutral"
          variant="ghost"
          size="sm"
          :aria-label="$t('recurring.history.toggle')"
          @click="showHistory = !showHistory"
        />

        <UDropdownMenu :items="menu">
          <UButton icon="i-lucide-ellipsis-vertical" color="neutral" variant="ghost" size="sm" :aria-label="$t('common.actions')" />
        </UDropdownMenu>
      </div>
    </div>

    <!-- Price history: month totals newest first, with the step-to-step change -->
    <div v-if="showHistory && history.length" class="mt-3 ml-8 space-y-1 rounded-md bg-elevated/40 p-3">
      <p class="mb-1 text-xs font-medium text-muted">
        {{ $t('recurring.history.title') }}
      </p>
      <div v-for="entry in history" :key="entry.month" class="text-sm">
        <div class="flex items-center justify-between gap-3">
          <span class="capitalize" :class="entry.month === month ? 'font-medium' : 'text-muted'">
            {{ formatMonth(entry.month) }}
          </span>
          <span class="flex items-center gap-2 tabular-nums">
            <UBadge
              v-if="changeBadge(entry.change)"
              :label="changeBadge(entry.change)!.label"
              :color="changeBadge(entry.change)!.color"
              variant="subtle"
              size="sm"
            />
            {{ formatMoney(entry.amount, currency) }}
          </span>
        </div>
        <!-- Each payment, so a wrongly linked one can be undone from here -->
        <div
          v-for="payment in entry.payments"
          :key="payment.id"
          class="flex items-center justify-between gap-3 pl-3 text-xs text-muted"
        >
          <span class="truncate">{{ formatFullDate(payment.date) }}<template v-if="entry.payments.length > 1"> · {{ formatMoney(payment.amount, payment.currency) }}</template></span>
          <UButton
            icon="i-lucide-unlink"
            color="neutral"
            variant="link"
            size="xs"
            class="p-0"
            :aria-label="$t('recurring.unlink')"
            @click="recurringStore.unlinkPayment(payment, bill)"
          />
        </div>
      </div>
    </div>
  </div>
</template>
