<script setup lang="ts">
import type { BillCandidate } from '~/stores/recurring'

// "I already entered this payment": pick an existing transaction to count as
// a bill's payment for the month — the catch-up path, where payments are
// entered in a batch before anyone opens the bills page.
const { formatMoney, formatFullDate, formatMonth } = useLocaleFormat()

const recurringStore = useRecurringStore()
const { linkOpen: open, linkTarget: target } = storeToRefs(recurringStore)

const candidates = ref<BillCandidate[]>([])
const loading = ref(false)
const saving = ref(false)
// Several picks at once: a bill paid in parts is several transactions.
const selected = ref(new Set<string>())

// What the month already has, so a second part is picked knowing the first.
const alreadyLinked = computed(() =>
  target.value ? billMonthStatus(target.value.bill, target.value.month) : null)

const selectedTotal = computed(() =>
  candidates.value.filter(tx => selected.value.has(tx.id)).reduce((sum, tx) => sum + tx.amount, 0))

function toggle(id: string) {
  const next = new Set(selected.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  selected.value = next
}

watch(open, async (isOpen) => {
  if (!isOpen || !target.value) return
  candidates.value = []
  selected.value = new Set()
  loading.value = true
  try {
    const { bill, month } = target.value
    candidates.value = await $fetch<BillCandidate[]>(`/api/v1/recurring/${bill.id}/candidates`, { query: { month } })
  }
  catch {
    candidates.value = []
  }
  finally {
    loading.value = false
  }
})

// The likeliest match first: same name, then same category, then same
// account, then inside the month itself (the list spills a week either side).
function score(tx: BillCandidate): number {
  const bill = target.value!.bill
  const name = bill.description.trim().toLowerCase()
  const description = (tx.description ?? '').toLowerCase()
  let points = 0
  if (description && (description.includes(name) || name.includes(description))) points += 8
  if (bill.categoryId && tx.categoryId === bill.categoryId) points += 4
  if (tx.accountId === bill.accountId) points += 2
  if (tx.date.startsWith(target.value!.month)) points += 1
  return points
}

const ranked = computed(() =>
  target.value
    ? [...candidates.value]
        .map(tx => ({ tx, score: score(tx) }))
        .sort((a, b) => b.score - a.score || b.tx.date.localeCompare(a.tx.date))
    : [])

async function link() {
  if (!target.value || !selected.value.size) return
  saving.value = true
  try {
    await recurringStore.linkTransactions([...selected.value], target.value.bill.id)
    open.value = false
  }
  catch {
    // Toasted by the store; keep the list open for another attempt.
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="$t('recurring.link.title')"
    :description="target ? $t('recurring.link.description', { description: target.bill.description, month: formatMonth(target.month) }) : undefined"
    :ui="{ content: 'max-w-lg' }"
  >
    <template #body>
      <div v-if="loading" class="space-y-2">
        <USkeleton v-for="i in 4" :key="i" class="h-12 w-full" />
      </div>

      <p v-else-if="!ranked.length" class="py-6 text-center text-sm text-muted">
        {{ $t('recurring.link.empty') }}
      </p>

      <div v-else class="space-y-3">
        <p v-if="alreadyLinked?.paid" class="text-sm text-muted">
          {{ $t('recurring.link.alreadyLinked', {
            count: alreadyLinked.paymentsInMonth.length,
            amount: formatMoney(alreadyLinked.paidAmount, target!.bill.account.currency),
          }, alreadyLinked.paymentsInMonth.length) }}
        </p>

        <div class="max-h-96 divide-y divide-default overflow-y-auto rounded-md border border-default">
          <button
            v-for="{ tx, score: points } in ranked"
            :key="tx.id"
            type="button"
            role="checkbox"
            :aria-checked="selected.has(tx.id)"
            :disabled="saving"
            class="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-elevated/50 disabled:opacity-50"
            :class="selected.has(tx.id) ? 'bg-elevated/50' : ''"
            @click="toggle(tx.id)"
          >
            <div class="flex min-w-0 items-center gap-3">
              <UIcon
                :name="selected.has(tx.id) ? 'i-lucide-square-check' : 'i-lucide-square'"
                class="size-5 shrink-0"
                :class="selected.has(tx.id) ? 'text-primary' : 'text-dimmed'"
              />
              <div class="min-w-0">
                <p class="flex items-center gap-2 truncate text-sm">
                  {{ tx.description || $t('recurring.link.noDescription') }}
                  <UBadge v-if="points >= 8" :label="$t('recurring.link.likely')" color="primary" variant="subtle" size="sm" />
                </p>
                <p class="text-xs text-muted">
                  {{ formatFullDate(tx.date) }} · {{ tx.account.name }}
                </p>
              </div>
            </div>
            <span class="shrink-0 text-sm tabular-nums">
              {{ formatMoney(tx.amount, tx.currency) }}
            </span>
          </button>
        </div>

        <div class="flex items-center justify-between gap-3">
          <p class="text-sm text-muted tabular-nums">
            <template v-if="selected.size">
              {{ $t('recurring.link.selected', { count: selected.size, amount: formatMoney(selectedTotal, target!.bill.account.currency) }, selected.size) }}
            </template>
          </p>
          <div class="flex gap-2">
            <UButton :label="$t('common.cancel')" color="neutral" variant="ghost" @click="open = false" />
            <UButton
              :label="$t('recurring.link.submit', { count: selected.size }, selected.size)"
              icon="i-lucide-link"
              :disabled="!selected.size"
              :loading="saving"
              @click="link"
            />
          </div>
        </div>
      </div>
    </template>
  </UModal>
</template>
