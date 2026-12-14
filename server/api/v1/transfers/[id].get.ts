// One transfer joined back into the shape the transfer form edits (the same
// fields it sends on create). Keyed by transferId, not by either leg's id. The
// form can't build this from a list row: an account's page loads only that
// account's leg, so the counterpart account and the other leg's fee are missing.
export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const transferId = getRouterParam(event, 'id')!

  const { expense, income, internalFee, externalFee } = await loadTransfer(userId, transferId)

  return {
    transferId,
    fromAccountId: expense.accountId,
    toAccountId: income.accountId,
    amount: Number(expense.amount),
    // Only a cross-currency pair has a received amount distinct from the amount sent.
    receivedAmount: income.currency !== expense.currency ? Number(income.amount) : null,
    internalFee: internalFee ? Number(internalFee.amount) : null,
    externalFee: externalFee ? Number(externalFee.amount) : null,
    date: expense.date,
    description: expense.description,
  }
})
