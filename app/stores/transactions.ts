import type { TransactionBatchInput, TransactionInput, TransferInput } from '~~/shared/schemas'

// Row shape the transaction modal edits — satisfied by items from any
// transactions list (the store's base page or a filter-keyed page list).
export interface TransactionRow {
  id: string
  accountId: string
  categoryId: string | null
  type: 'INCOME' | 'EXPENSE'
  amount: string | number
  date: string
  description: string | null
  // Linked fees: the amounts of this row's fee rows (enriched by the list API),
  // and the parent id when this row IS a fee (fee rows can't nest fees).
  internalFee?: string | number | null
  externalFee?: string | number | null
  feeOfId?: string | null
  // The monthly bill this row pays, when it was entered through a bill's Pay.
  recurringId?: string | null
}

// What a shortcut (an account page's "add to this account") hands the modal —
// no id, so it opens in create mode with these fields filled in.
export type TransactionPrefill = Partial<Omit<TransactionRow, 'id'>>

// The account batch entry writes into: always the untouched (native-currency)
// account, never a USD-valued shadow — `balance` drives the projected balance.
export interface BatchAccount {
  id: string
  name: string
  type: string
  currency: string
  balance: number
}

// Opened from reconcile: the difference (real − recorded) still to explain, so
// the grid can count it down as rows are added.
export interface BatchTarget {
  diff: number
}

// Which side of a transfer a shortcut has already picked.
export type TransferPrefill = Partial<Pick<TransferInput, 'fromAccountId' | 'toAccountId'>>

// A saved transfer as the transfer modal edits it (GET /api/v1/transfers/:id):
// both legs joined back into from/to, plus each leg's fee.
export interface TransferDetail {
  transferId: string
  fromAccountId: string
  toAccountId: string
  amount: number
  receivedAmount: number | null
  internalFee: number | null
  externalFee: number | null
  date: string
  description: string | null
}

export const useTransactionsStore = defineStore('transactions', () => {
  // Base (unfiltered) first page — what the dashboard consumes. Filtered lists
  // keep their own filter-derived useFetch keys via useTransactions(filters);
  // they still refetch after mutations because we refresh every loaded query.
  const { data, refresh, status } = useFetch('/api/v1/transactions', {
    key: 'transactions',
    query: { limit: 50 },
    default: () => ({ items: [], nextCursor: null }),
  })

  const { confirm } = useConfirm()
  const { run } = useMutations()
  const toast = useToast()
  // Stores can't use useI18n() (no component instance) — $i18n is the safe
  // accessor. Translate inside action bodies (event time), never at setup,
  // so a locale switch never leaves stale-language toasts.
  const { $i18n } = useNuxtApp()

  // Refresh every loaded query after a mutation: derived balances ('accounts'),
  // goal progress, and any transaction list on screen, whatever filters it carries.
  const refreshAll = () => refreshNuxtData()

  // Create/update rethrow so the calling modal can stay open on failure.
  const createTransaction = (input: TransactionInput) => run({
    action: () => $fetch('/api/v1/transactions', { method: 'POST', body: input }),
    refresh: refreshAll,
    success: 'transactions.toasts.saved',
    failure: 'save',
    rethrow: true,
  })

  const updateTransaction = (id: string, input: Partial<TransactionInput>) => run({
    action: () => $fetch(`/api/v1/transactions/${id}`, { method: 'PATCH', body: input }),
    refresh: refreshAll,
    success: 'transactions.toasts.updated',
    failure: 'update',
    rethrow: true,
  })

  // The success toast is added here rather than via `run`'s `success`, which
  // can't interpolate — the count is the useful part ("12 transactions added").
  async function createBatch(input: TransactionBatchInput) {
    const result = await run({
      action: () => $fetch('/api/v1/transactions/batch', { method: 'POST', body: input }),
      refresh: refreshAll,
      failure: 'save',
      rethrow: true,
    })
    toast.add({ title: $i18n.t('transactions.batch.toasts.saved', { count: result.created }, result.created), color: 'success' })
    return result
  }

  // No rethrow: delete has no modal to keep open — the toast is the whole story.
  async function deleteTransaction(id: string): Promise<boolean> {
    const result = await run({
      action: () => $fetch(`/api/v1/transactions/${id}`, { method: 'DELETE' }),
      refresh: refreshAll,
      success: 'transactions.toasts.deleted',
      failure: 'delete',
    })
    return result !== undefined
  }

  const createTransfer = (input: TransferInput) => run({
    action: () => $fetch('/api/v1/transfers', { method: 'POST', body: input }),
    refresh: refreshAll,
    success: 'transfers.toasts.complete',
    failure: 'transfers.toasts.failed',
    rethrow: true,
  })

  // The cast pins the typed route: a bare `${string}` segment also matches the
  // GET-only /api/v1/transfers/routes sibling, which would reject PATCH.
  const updateTransfer = (transferId: string, input: TransferInput) => run({
    action: () => $fetch(`/api/v1/transfers/${transferId}` as '/api/v1/transfers/:id', { method: 'PATCH', body: input }),
    refresh: refreshAll,
    success: 'transfers.toasts.updated',
    failure: 'update',
    rethrow: true,
  })

  // --- Transaction modal (create/edit) ---
  const { modalOpen, editing, openCreate, openEdit } = useEditorModal<TransactionRow | TransactionPrefill, TransactionPrefill>()

  // --- Batch entry modal ("catch-up mode") ---
  const batchModalOpen = ref(false)
  const batchAccount = ref<BatchAccount>()
  const batchTarget = ref<BatchTarget>()

  function openBatch(account: BatchAccount, target?: BatchTarget) {
    batchAccount.value = { ...account }
    batchTarget.value = target ? { ...target } : undefined
    batchModalOpen.value = true
  }

  // --- Transfer modal (create/edit) ---
  const transferModalOpen = ref(false)
  const transferPrefill = ref<TransferPrefill>()
  // Set = edit mode. A list row can't fill the form on its own (an account
  // page holds only one leg), so the whole transfer is fetched first.
  const editingTransfer = ref<TransferDetail>()

  function openTransfer(prefill?: TransferPrefill) {
    transferPrefill.value = prefill ? { ...prefill } : undefined
    editingTransfer.value = undefined
    transferModalOpen.value = true
  }

  // Fetched before opening, so the form is never shown empty; a failed load
  // toasts and leaves the modal closed.
  async function openTransferEdit(transferId: string) {
    const transfer = await run({
      action: () => $fetch<TransferDetail>(`/api/v1/transfers/${transferId}`),
      failure: 'transfers.toasts.loadFailed',
    })
    if (!transfer) return
    transferPrefill.value = undefined
    editingTransfer.value = transfer
    transferModalOpen.value = true
  }

  // Deleting either leg of a transfer deletes both — the copy says so.
  async function confirmDelete(tx: {
    id: string
    transferId?: string | null
    type: 'INCOME' | 'EXPENSE'
    amount: string | number
    currency: string
    internalFee?: string | number | null
    externalFee?: string | number | null
  }): Promise<boolean> {
    const isTransfer = !!tx.transferId
    const hasFees = Number(tx.internalFee ?? 0) + Number(tx.externalFee ?? 0) > 0
    const feeNote = hasFees ? ` ${$i18n.t('transactions.confirmDelete.feeNote')}` : ''
    const amount = formatMoney(Number(tx.amount), tx.currency, NUMBER_LOCALES[$i18n.locale.value])
    const confirmed = await confirm({
      title: isTransfer ? $i18n.t('transactions.confirmDelete.transferTitle') : $i18n.t('transactions.confirmDelete.title'),
      message: (isTransfer
        ? $i18n.t('transactions.confirmDelete.transferMessage', { amount })
        : $i18n.t(tx.type === 'INCOME' ? 'transactions.confirmDelete.incomeMessage' : 'transactions.confirmDelete.expenseMessage', { amount })
      ) + feeNote,
    })
    return confirmed ? await deleteTransaction(tx.id) : false
  }

  return {
    data,
    refresh,
    status,
    createTransaction,
    updateTransaction,
    deleteTransaction,
    createBatch,
    createTransfer,
    updateTransfer,
    modalOpen,
    editing,
    openCreate,
    openEdit,
    batchModalOpen,
    batchAccount,
    batchTarget,
    openBatch,
    transferModalOpen,
    transferPrefill,
    editingTransfer,
    openTransfer,
    openTransferEdit,
    confirmDelete,
  }
})
