<script setup lang="ts">
import { MAX_BATCH_ROWS, transactionBatchRowSchema, type TransactionBatchRow, type TransactionType } from '~~/shared/schemas'
import { type CategorizationRule, matchCategory } from '~~/shared/rules'

// Batch entry ("catch-up mode"): the user sits with their bank app and types a
// week of movements on one account. One row per transaction, keyboard-first,
// saved all at once — instead of one modal round-trip per row.

const { t } = useI18n()
const { formatMoney } = useLocaleFormat()
const { categoryLabel, sortCategories } = useCategoryLabel()

const transactionsStore = useTransactionsStore()
const { batchModalOpen: open, batchAccount: account, batchTarget: target } = storeToRefs(transactionsStore)
const { createBatch } = transactionsStore

const { data: categories } = useCategories()
const { rules: rawRules } = storeToRefs(useRulesStore())

interface Row {
  key: number
  date: string
  type: TransactionType
  amount: number | null
  description: string
  categoryId: string | null
}

let nextKey = 0
const blankRow = (from?: Row): Row => ({
  key: nextKey++,
  // Carry-forward: a statement is read top to bottom, so the next line is
  // usually the same day and the same direction as the one just typed.
  date: from?.date ?? toISODate(new Date()),
  type: from?.type ?? 'EXPENSE',
  amount: null,
  description: '',
  categoryId: null,
})

const rows = ref<Row[]>([])

// --- Draft safety ---
// A catch-up session can be long; an accidental close or reload shouldn't throw
// it away. Unsent rows live in this browser only, per account, and are offered
// back on the next open. Storage can be missing or throw (private mode), so
// every access is guarded and the modal works the same without it.
type DraftRow = Omit<Row, 'key'>
const draftKey = (accountId: string) => `batch-draft:${accountId}`
const pendingDraft = ref<DraftRow[] | null>(null)

const hasContent = (r: Pick<Row, 'amount' | 'description'>) => !!Number(r.amount) || !!r.description.trim()

function readDraft(accountId: string): DraftRow[] | null {
  try {
    const raw = localStorage.getItem(draftKey(accountId))
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return null
    const restored = parsed
      .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
      .map(r => ({
        date: typeof r.date === 'string' && r.date ? r.date : toISODate(new Date()),
        type: (r.type === 'INCOME' ? 'INCOME' : 'EXPENSE') as TransactionType,
        amount: typeof r.amount === 'number' && r.amount > 0 ? r.amount : null,
        description: typeof r.description === 'string' ? r.description : '',
        categoryId: typeof r.categoryId === 'string' ? r.categoryId : null,
      }))
      .filter(hasContent)
    return restored.length ? restored : null
  }
  catch {
    return null
  }
}

function writeDraft(accountId: string, value: Row[]) {
  try {
    const keep = value.filter(hasContent).map(({ key: _key, ...r }) => r)
    // Emptying the grid empties the draft too, or cleared rows would come back.
    if (keep.length) localStorage.setItem(draftKey(accountId), JSON.stringify(keep))
    else localStorage.removeItem(draftKey(accountId))
  }
  catch {
    // Storage unavailable — the draft is a convenience, not a guarantee.
  }
}

function clearDraft(accountId: string) {
  try {
    localStorage.removeItem(draftKey(accountId))
  }
  catch {
    // Nothing to clear without storage.
  }
}

// Writes are held back while the restore offer is showing, so typing a new row
// can't silently overwrite the old draft before the user has decided on it.
watch(rows, (value) => {
  if (!open.value || !account.value || pendingDraft.value) return
  writeDraft(account.value.id, value)
}, { deep: true })

function restoreDraft() {
  if (!pendingDraft.value) return
  // Rows already typed this session are kept above the restored ones.
  const typed = rows.value.filter(hasContent)
  rows.value = [...typed, ...pendingDraft.value.map(r => ({ ...r, key: nextKey++ }))]
  pendingDraft.value = null
}

function discardDraft() {
  if (account.value) clearDraft(account.value.id)
  pendingDraft.value = null
  // Persist whatever was typed while the offer was up.
  if (account.value) writeDraft(account.value.id, rows.value)
}

const { saving, submit } = useModalForm(open, () => {
  rows.value = [blankRow()]
  pendingDraft.value = account.value ? readDraft(account.value.id) : null
})

// --- Rows ---
const container = ref<HTMLElement>()

async function focusAmount(key: number) {
  await nextTick()
  container.value?.querySelector<HTMLInputElement>(`[data-row="${key}"] input[type="number"]`)?.focus()
}

function addRow() {
  const row = blankRow(rows.value.at(-1))
  rows.value.push(row)
  focusAmount(row.key)
}

// Enter moves down a row (creating one at the end), so a statement can be
// typed without touching the mouse.
function onEnter(index: number) {
  const next = rows.value[index + 1]
  if (next) focusAmount(next.key)
  else addRow()
}

function removeRow(index: number) {
  rows.value.splice(index, 1)
  if (!rows.value.length) rows.value.push(blankRow())
}

function toggleType(row: Row) {
  row.type = row.type === 'EXPENSE' ? 'INCOME' : 'EXPENSE'
  // Same rule as the single-transaction modal: a typed category can't follow
  // the row to the other side.
  const selected = (categories.value ?? []).find(c => c.id === row.categoryId)
  if (selected?.type && selected.type !== row.type) row.categoryId = null
}

// --- Categories & rule suggestions ---
const categoryItems = computed(() => {
  const build = (type: TransactionType) => [
    { label: t('transactions.modal.noCategory'), value: null },
    ...sortCategories((categories.value ?? []).filter(c => !c.type || c.type === type))
      .map(c => ({ label: categoryLabel(c), value: c.id as string | null, icon: c.icon ?? undefined })),
  ]
  return { EXPENSE: build('EXPENSE'), INCOME: build('INCOME') }
})

// The same rules, in the same priority order, the server applies on save — so
// the suggestion shown is exactly the category the row will get.
const rules = computed<CategorizationRule[]>(() =>
  (rawRules.value ?? [])
    .filter(r => r.enabled)
    .map(r => ({
      keyword: r.keyword,
      categoryId: r.categoryId,
      categoryType: (r.category.type as TransactionType | null) ?? null,
    })),
)

function categoryPlaceholder(row: Row) {
  const suggestedId = matchCategory(row.description, row.type, rules.value)
  const suggested = suggestedId && (categories.value ?? []).find(c => c.id === suggestedId)
  return suggested
    ? t('transactions.batch.suggested', { category: categoryLabel(suggested) })
    : t('transactions.modal.noCategory')
}

// --- Validation & totals ---
const currency = computed(() => account.value?.currency)
const liability = computed(() => account.value ? accountGroup(account.value.type) === 'liability' : false)

// Rows with no amount are simply skipped — a trailing blank row is the normal
// state of the grid, not an error.
const filled = computed(() => rows.value.filter(r => Number(r.amount) > 0))

const toPayload = (r: Row, currency?: string): TransactionBatchRow => ({
  type: r.type,
  amount: roundToCurrency(Number(r.amount), currency),
  date: new Date(r.date),
  description: r.description.trim() || null,
  categoryId: r.categoryId,
})

// Checked against the same schema the server parses, so a row the grid
// accepts is a row the endpoint accepts.
function rowError(row: Row): boolean {
  if (!(Number(row.amount) > 0)) return false
  return !transactionBatchRowSchema.safeParse(toPayload(row, currency.value)).success
}
const hasErrors = computed(() => filled.value.some(rowError))
const tooMany = computed(() => filled.value.length > MAX_BATCH_ROWS)

const totals = computed(() => {
  let income = 0
  let expense = 0
  for (const r of filled.value) {
    const amount = roundToCurrency(Number(r.amount), currency.value)
    if (r.type === 'INCOME') income += amount
    else expense += amount
  }
  // A liability stores what's owed: charges (expenses) grow it, payments shrink it.
  const change = liability.value ? expense - income : income - expense
  return {
    income: roundToCurrency(income, currency.value),
    expense: roundToCurrency(expense, currency.value),
    change,
    projected: roundToCurrency((account.value?.balance ?? 0) + change, currency.value),
  }
})

// Opened from reconcile: what's still unexplained after these rows. Same
// half-unit dead zone as the reconcile modal, so "closed" agrees with it.
const remainingGap = computed(() => {
  if (!target.value) return null
  const gap = roundToCurrency(target.value.diff - totals.value.change, currency.value)
  return Math.abs(gap) < currencyEpsilon(currency.value) / 2 ? 0 : gap
})

const canSave = computed(() => !!filled.value.length && !hasErrors.value && !tooMany.value)

function onSubmit() {
  const batchAccount = account.value
  if (!batchAccount || !canSave.value || saving.value) return
  const payload = filled.value.map(r => toPayload(r, batchAccount.currency))
  return submit(
    () => createBatch({ accountId: batchAccount.id, rows: payload }),
    () => clearDraft(batchAccount.id),
  )
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="account ? $t('transactions.batch.titleNamed', { name: account.name }) : $t('transactions.batch.title')"
    :description="$t('transactions.batch.intro')"
    :ui="{ content: 'sm:max-w-4xl' }"
  >
    <template #body>
      <form
        class="space-y-4"
        @submit.prevent="onSubmit"
        @keydown.meta.enter.prevent="onSubmit"
        @keydown.ctrl.enter.prevent="onSubmit"
      >
        <UAlert
          v-if="pendingDraft"
          color="info"
          variant="subtle"
          icon="i-lucide-history"
          :title="$t('transactions.batch.draftTitle', { count: pendingDraft.length }, pendingDraft.length)"
          :actions="[
            { label: $t('transactions.batch.restore'), color: 'info', variant: 'solid', size: 'xs', onClick: restoreDraft },
            { label: $t('transactions.batch.discard'), color: 'neutral', variant: 'ghost', size: 'xs', onClick: discardDraft },
          ]"
        />

        <div ref="container" class="space-y-3 sm:space-y-1.5">
          <!-- Column labels: on a phone each row wraps into a small card instead. -->
          <div class="hidden sm:grid grid-cols-[9.5rem_2rem_8rem_minmax(0,1fr)_12rem_2rem] gap-2 px-0.5 text-xs text-muted">
            <span>{{ $t('common.date') }}</span>
            <span />
            <span>{{ $t('common.amount') }}</span>
            <span>{{ $t('common.description') }}</span>
            <span>{{ $t('transactions.modal.category') }}</span>
            <span />
          </div>

          <div
            v-for="(row, index) in rows"
            :key="row.key"
            :data-row="row.key"
            class="flex flex-wrap items-center gap-2 rounded-md sm:grid sm:grid-cols-[9.5rem_2rem_8rem_minmax(0,1fr)_12rem_2rem]"
            :class="rowError(row) ? 'ring-1 ring-error p-1 -m-1' : ''"
          >
            <UInput
              v-model="row.date"
              type="date"
              class="w-36 sm:w-full"
              :aria-label="$t('common.date')"
              @keydown.enter.exact.prevent="onEnter(index)"
            />
            <UButton
              :icon="row.type === 'EXPENSE' ? 'i-lucide-minus' : 'i-lucide-plus'"
              :color="row.type === 'EXPENSE' ? 'error' : 'success'"
              variant="subtle"
              square
              :aria-label="row.type === 'EXPENSE' ? $t('transactions.expense') : $t('transactions.income')"
              :title="$t('transactions.batch.toggleType')"
              @click="toggleType(row)"
            />
            <UInput
              v-model.number="row.amount"
              type="number"
              :step="amountStep(currency)"
              min="0"
              placeholder="0.00"
              class="min-w-0 flex-1 sm:w-full"
              :aria-label="$t('common.amount')"
              :autofocus="index === 0"
              @keydown.enter.exact.prevent="onEnter(index)"
            />
            <UInput
              v-model="row.description"
              :maxlength="200"
              :placeholder="$t('common.optionalNote')"
              class="basis-full sm:basis-auto"
              :aria-label="$t('common.description')"
              @keydown.enter.exact.prevent="onEnter(index)"
            />
            <USelectMenu
              v-model="row.categoryId"
              :items="categoryItems[row.type]"
              value-key="value"
              :placeholder="categoryPlaceholder(row)"
              class="min-w-0 flex-1 sm:w-full"
              :aria-label="$t('transactions.modal.category')"
            />
            <UButton
              icon="i-lucide-x"
              color="neutral"
              variant="ghost"
              square
              :aria-label="$t('transactions.batch.removeRow')"
              @click="removeRow(index)"
            />
          </div>
        </div>

        <UButton
          :label="$t('transactions.batch.addRow')"
          icon="i-lucide-plus"
          color="neutral"
          variant="ghost"
          size="sm"
          @click="addRow"
        />

        <div v-if="account" class="rounded-lg bg-elevated/50 px-3 py-2 text-sm space-y-1">
          <p class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <span class="text-muted">
              {{ $t('transactions.batch.rowCount', { count: filled.length }, filled.length) }}
            </span>
            <span class="tabular-nums">
              <span class="text-success">+{{ formatMoney(totals.income, account.currency) }}</span>
              <span class="mx-1.5 text-muted">·</span>
              <span class="text-error">−{{ formatMoney(totals.expense, account.currency) }}</span>
            </span>
          </p>
          <p class="flex items-center justify-between gap-4">
            <span class="text-muted">{{ liability ? $t('transactions.batch.projectedOwed') : $t('transactions.batch.projectedBalance') }}</span>
            <span class="font-semibold tabular-nums">{{ formatMoney(totals.projected, account.currency) }}</span>
          </p>
          <p v-if="remainingGap !== null" class="flex items-center justify-between gap-4" :class="remainingGap === 0 ? 'text-success' : 'text-warning'">
            <span>{{ remainingGap === 0 ? $t('transactions.batch.gapClosed') : $t('transactions.batch.remainingGap') }}</span>
            <span v-if="remainingGap !== 0" class="font-semibold tabular-nums">{{ formatMoney(remainingGap, account.currency) }}</span>
          </p>
          <p v-if="tooMany" class="text-xs text-error">
            {{ $t('transactions.batch.tooMany', { max: MAX_BATCH_ROWS }) }}
          </p>
        </div>

        <ModalActions
          :submit-label="$t('transactions.batch.submit', { count: filled.length }, filled.length)"
          :saving="saving"
          :disabled="!canSave"
          @cancel="open = false"
        />
      </form>
    </template>
  </UModal>
</template>
