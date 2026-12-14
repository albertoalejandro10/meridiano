import { format } from 'date-fns'
import type { RecurringInput, TransactionType } from '~~/shared/schemas'
import type { BillPayment } from '~/utils/recurring'

// A monthly bill as served by /api/v1/recurring. `amount` is the optional
// estimate; `payments` are its linked transactions (last 24 months, newest
// first) — every per-month figure is derived from them (app/utils/recurring.ts).
export interface RecurringTemplate {
  id: string
  accountId: string
  categoryId: string | null
  type: TransactionType
  amount: number | null
  description: string
  startDate: string
  endDate: string | null
  enabled: boolean
  account: { id: string, name: string, currency: string, archived: boolean }
  category: { id: string, name: string, slug: string | null, icon: string | null } | null
  payments: BillPayment[]
}

// Prefill for the create modal — how a detected subscription on the analytics
// page becomes a tracked bill in one click.
export type RecurringPrefill = Partial<Pick<
  RecurringTemplate,
  'description' | 'amount' | 'categoryId' | 'accountId' | 'startDate' | 'type'
>>

// A transaction that could be linked as a bill's payment (GET …/candidates).
export interface BillCandidate {
  id: string
  accountId: string
  date: string
  amount: number
  currency: string
  description: string | null
  categoryId: string | null
  account: { name: string }
}

export const useRecurringStore = defineStore('recurring', () => {
  const { data, refresh, status } = useFetch('/api/v1/recurring', {
    key: 'recurring',
    default: () => ({ templates: [] as RecurringTemplate[] }),
  })

  const templates = computed(() => data.value.templates)

  const currentMonth = () => format(new Date(), 'yyyy-MM')

  // Bills still to pay this month — the sidebar badge and the budgets
  // "committed" figure. Archived accounts can't take a payment, so their
  // bills never nag.
  const unpaidThisMonth = computed(() => {
    const month = currentMonth()
    return templates.value
      .filter(bill => bill.enabled && !bill.account.archived)
      .map(bill => ({ bill, status: billMonthStatus(bill, month) }))
      .filter(({ status }) => status.applies && !status.paid)
  })

  const toast = useToast()
  const { confirm } = useConfirm()
  const { run } = useMutations()
  // Stores can't use useI18n() (no component instance) — $i18n is the safe
  // accessor. Translate inside action bodies (event time), never at setup.
  const { $i18n } = useNuxtApp()

  // Create/update rethrow so the calling modal can stay open on failure.
  // Bills are leaf data (no transaction is written), so only this key refreshes.
  const createRecurring = (input: RecurringInput) => run({
    action: () => $fetch('/api/v1/recurring', { method: 'POST', body: input }),
    refresh,
    success: 'recurring.toasts.created',
    failure: 'create',
    rethrow: true,
  })

  const updateRecurring = (id: string, input: Partial<RecurringInput>) => run({
    action: () => $fetch(`/api/v1/recurring/${id}`, { method: 'PATCH', body: input }),
    refresh,
    success: 'recurring.toasts.updated',
    failure: 'update',
    rethrow: true,
  })

  const deleteRecurring = (id: string) => run({
    action: () => $fetch(`/api/v1/recurring/${id}`, { method: 'DELETE' }),
    refresh,
    success: 'recurring.toasts.deleted',
    failure: 'delete',
  })

  // --- Paying: the ordinary transaction modal, prefilled and linked ---
  function pay(bill: RecurringTemplate, month: string) {
    const { expected, paid, paidAmount } = billMonthStatus(bill, month)
    // A further payment in an already-paid month is the rest of a split bill:
    // prefill what's left of the expectation, or nothing once it's covered.
    const currency = bill.account.currency
    const amount = !paid
      ? expected
      : expected != null && expected - paidAmount > currencyEpsilon(currency)
        ? roundToCurrency(expected - paidAmount, currency)
        : null
    useTransactionsStore().openCreate({
      accountId: bill.accountId,
      categoryId: bill.categoryId,
      type: bill.type,
      description: bill.description,
      amount: amount ?? undefined,
      date: billPayDate(bill, month, currentMonth()),
      recurringId: bill.id,
    })
  }

  // Linking/unlinking edits a transaction's recurringId — nothing about
  // balances changes, but the transaction lists carry the field, so refresh
  // everything like any transaction mutation. Several at once covers a bill
  // paid in parts; the count is in the toast, so this one reports itself.
  async function linkTransactions(transactionIds: string[], recurringId: string) {
    await run({
      action: () => Promise.all(transactionIds.map(id =>
        $fetch(`/api/v1/transactions/${id}`, { method: 'PATCH', body: { recurringId } }))),
      refresh: () => refreshNuxtData(),
      failure: 'update',
      // Refresh on failure too: some PATCHes may have landed before one failed.
      refreshOnError: true,
      rethrow: true,
    })
    const count = transactionIds.length
    toast.add({ title: $i18n.t('recurring.toasts.linked', { count }, count), color: 'success' })
  }

  async function unlinkPayment(payment: BillPayment, bill: RecurringTemplate) {
    const confirmed = await confirm({
      title: $i18n.t('recurring.confirmUnlink.title'),
      message: $i18n.t('recurring.confirmUnlink.message', { description: bill.description }),
    })
    if (!confirmed) return
    await run({
      action: () => $fetch(`/api/v1/transactions/${payment.id}`, { method: 'PATCH', body: { recurringId: null } }),
      refresh: () => refreshNuxtData(),
      success: 'recurring.toasts.unlinked',
      failure: 'update',
    })
  }

  // --- Bill modal (create/edit) ---
  const { modalOpen, editing, openCreate, openEdit } = useEditorModal<RecurringTemplate | RecurringPrefill, RecurringPrefill>()

  async function confirmDelete(bill: RecurringTemplate) {
    const confirmed = await confirm({
      title: $i18n.t('recurring.confirmDelete.title'),
      message: $i18n.t('recurring.confirmDelete.message', { description: bill.description }),
    })
    if (confirmed) await deleteRecurring(bill.id)
  }

  // --- Link modal ("I already entered this payment") ---
  const linkOpen = ref(false)
  const linkTarget = ref<{ bill: RecurringTemplate, month: string }>()

  function openLink(bill: RecurringTemplate, month: string) {
    linkTarget.value = { bill, month }
    linkOpen.value = true
  }

  return {
    templates,
    unpaidThisMonth,
    refresh,
    status,
    createRecurring,
    updateRecurring,
    deleteRecurring,
    pay,
    linkTransactions,
    unlinkPayment,
    modalOpen,
    editing,
    openCreate,
    openEdit,
    confirmDelete,
    linkOpen,
    linkTarget,
    openLink,
  }
})
