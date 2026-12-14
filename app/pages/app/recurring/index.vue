<script setup lang="ts">
import { format } from 'date-fns'

definePageMeta({ layout: 'dashboard' })

const { t } = useI18n()
const { formatMoneyByCurrency, formatMonth } = useLocaleFormat()

useSeoMeta({ title: () => t('recurring.title') })

const recurringStore = useRecurringStore()
const { templates } = storeToRefs(recurringStore)

// Month navigation is pure client-side: every bill ships its payment history,
// so another month is just another derivation.
const currentMonth = format(new Date(), 'yyyy-MM')
const viewMonth = ref(currentMonth)
const isCurrentMonth = computed(() => viewMonth.value === currentMonth)

// A bill on an archived account can't take a payment any more, so it only
// shows in months it was actually paid.
const rows = computed(() =>
  templates.value
    .filter(bill => bill.enabled)
    .map(bill => ({ bill, status: billMonthStatus(bill, viewMonth.value) }))
    .filter(({ bill, status }) => status.applies && (!bill.account.archived || status.paid)))

const unpaid = computed(() => rows.value.filter(row => !row.status.paid))
const paid = computed(() => rows.value.filter(row => row.status.paid))
const paused = computed(() => templates.value.filter(bill => !bill.enabled))

// --- Summary: expenses only, per currency (amounts are never summed across
// currencies) ---
const expenseRows = computed(() => rows.value.filter(row => row.bill.type === 'EXPENSE'))
const paidCount = computed(() => expenseRows.value.filter(row => row.status.paid).length)

const paidTotals = computed(() => formatMoneyByCurrency(sumByCurrency(
  expenseRows.value
    .filter(row => row.status.paid)
    .map(row => ({ currency: row.bill.account.currency, amount: row.status.paidAmount })),
  row => row.amount,
)))

const remainingTotals = computed(() => formatMoneyByCurrency(sumByCurrency(
  expenseRows.value
    .filter(row => !row.status.paid && row.status.expected != null)
    .map(row => ({ currency: row.bill.account.currency, amount: row.status.expected! })),
  row => row.amount,
)))

// Unpaid bills with neither a past payment nor an estimate — flagged so the
// remaining figure never reads as complete when it isn't.
const withoutAmount = computed(() =>
  expenseRows.value.filter(row => !row.status.paid && row.status.expected == null).length)

const showPaused = ref(false)

const breadcrumbItems = useBreadcrumbs([
  { labelKey: 'recurring.title', icon: 'i-lucide-receipt-text', to: '/app/recurring' },
])
</script>

<template>
  <UDashboardPanel id="recurring">
    <template #body>
      <div class="space-y-6">
        <UBreadcrumb :items="breadcrumbItems" />

        <div class="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 class="text-xl font-semibold">
              {{ $t('recurring.title') }}
            </h1>
            <p class="text-sm text-muted">
              {{ $t('recurring.subtitle') }}
            </p>
          </div>
          <UButton :label="$t('recurring.new')" icon="i-lucide-plus" @click="recurringStore.openCreate()" />
        </div>

        <template v-if="templates.length">
          <!-- month navigator -->
          <div class="flex items-center gap-2">
            <UButton
              icon="i-lucide-chevron-left"
              color="neutral"
              variant="ghost"
              :aria-label="$t('recurring.prevMonth')"
              @click="viewMonth = shiftMonthStr(viewMonth, -1)"
            />
            <span class="min-w-28 text-center font-medium capitalize">{{ formatMonth(viewMonth) }}</span>
            <UButton
              icon="i-lucide-chevron-right"
              color="neutral"
              variant="ghost"
              :aria-label="$t('recurring.nextMonth')"
              @click="viewMonth = shiftMonthStr(viewMonth, 1)"
            />
            <UButton
              v-if="!isCurrentMonth"
              :label="$t('recurring.thisMonth')"
              color="neutral"
              variant="soft"
              size="sm"
              @click="viewMonth = currentMonth"
            />
          </div>

          <!-- Summary: paid vs remaining -->
          <UPageCard v-if="expenseRows.length" variant="subtle">
            <div class="space-y-4">
              <div class="flex items-baseline justify-between gap-3">
                <p class="text-sm font-medium">
                  {{ $t('recurring.summary.progress', { paid: paidCount, total: expenseRows.length }) }}
                </p>
                <p v-if="paidCount === expenseRows.length" class="text-sm text-success">
                  {{ $t('recurring.summary.allPaid') }}
                </p>
              </div>
              <UProgress :model-value="paidCount" :max="expenseRows.length" size="sm" />
              <div class="grid gap-4 sm:grid-cols-2">
                <div>
                  <p class="text-sm text-muted">
                    {{ $t('recurring.summary.paid') }}
                  </p>
                  <p class="text-xl font-semibold tabular-nums">
                    {{ paidTotals || '—' }}
                  </p>
                </div>
                <div>
                  <p class="text-sm text-muted">
                    {{ $t('recurring.summary.remaining') }}
                  </p>
                  <p class="text-xl font-semibold tabular-nums">
                    {{ remainingTotals || '—' }}
                  </p>
                  <p v-if="withoutAmount" class="text-xs text-muted">
                    {{ $t('recurring.summary.withoutAmount', { count: withoutAmount }, withoutAmount) }}
                  </p>
                </div>
              </div>
            </div>
          </UPageCard>

          <!-- To pay -->
          <div v-if="unpaid.length" class="space-y-2">
            <h2 class="text-sm font-medium text-muted">
              {{ $t('recurring.toPay') }}
            </h2>
            <UPageCard variant="subtle" :ui="{ body: 'p-0 sm:p-0 divide-y divide-default' }">
              <RecurringBillRow
                v-for="row in unpaid"
                :key="row.bill.id"
                :bill="row.bill"
                :status="row.status"
                :month="viewMonth"
              />
            </UPageCard>
          </div>

          <!-- Paid -->
          <div v-if="paid.length" class="space-y-2">
            <h2 class="text-sm font-medium text-muted">
              {{ $t('recurring.paid') }}
            </h2>
            <UPageCard variant="subtle" :ui="{ body: 'p-0 sm:p-0 divide-y divide-default' }">
              <RecurringBillRow
                v-for="row in paid"
                :key="row.bill.id"
                :bill="row.bill"
                :status="row.status"
                :month="viewMonth"
              />
            </UPageCard>
          </div>

          <p v-if="!rows.length" class="py-6 text-center text-sm text-muted">
            {{ $t('recurring.noneThisMonth') }}
          </p>

          <!-- Paused -->
          <div v-if="paused.length" class="space-y-2">
            <UButton
              :label="$t('recurring.pausedCount', { count: paused.length }, paused.length)"
              :trailing-icon="showPaused ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
              color="neutral"
              variant="link"
              class="px-0"
              @click="showPaused = !showPaused"
            />
            <UPageCard v-if="showPaused" variant="subtle" :ui="{ body: 'p-0 sm:p-0 divide-y divide-default' }">
              <RecurringBillRow
                v-for="bill in paused"
                :key="bill.id"
                :bill="bill"
                :status="billMonthStatus(bill, viewMonth)"
                :month="viewMonth"
              />
            </UPageCard>
          </div>
        </template>

        <UPageCard v-else variant="subtle">
          <div class="py-8 text-center">
            <UIcon name="i-lucide-receipt-text" class="mx-auto size-8 text-dimmed" />
            <p class="mt-3 text-sm font-medium">
              {{ $t('recurring.empty') }}
            </p>
            <p class="mt-1 text-sm text-muted">
              {{ $t('recurring.emptyHint') }}
            </p>
            <UButton class="mt-4" :label="$t('recurring.new')" icon="i-lucide-plus" @click="recurringStore.openCreate()" />
          </div>
        </UPageCard>
      </div>
    </template>
  </UDashboardPanel>
</template>
