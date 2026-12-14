import { db } from '@nuxthub/db'
import type { TransferInput } from '~~/shared/schemas'

/**
 * Validate a transfer's two accounts and work out what lands on the
 * destination — shared by create and edit so the two never apply different
 * rules.
 *
 * `currentAccountIds` are the accounts an edited transfer already uses. An
 * archived account may stay on its transfer (selling an asset archives the
 * source, and the sale must stay editable) but can never be newly added to one.
 */
export async function resolveTransferAccounts(userId: string, body: TransferInput, currentAccountIds: string[] = []) {
  const [from, to] = await Promise.all([
    db.query.accounts.findFirst({ where: (a, { and, eq }) => and(eq(a.id, body.fromAccountId), eq(a.userId, userId)) }),
    db.query.accounts.findFirst({ where: (a, { and, eq }) => and(eq(a.id, body.toAccountId), eq(a.userId, userId)) }),
  ])
  if (!from || !to) throw createError({ statusCode: 404, statusMessage: 'Account not found' })
  if ([from, to].some(a => a.archived && !currentAccountIds.includes(a.id))) {
    throw createError({ statusCode: 400, statusMessage: 'Archived accounts cannot take part in a transfer' })
  }
  // Cross-currency transfers carry the exact amount landing on the destination
  // (in its currency); the FX rate stays implicit in the pair. Same-currency
  // transfers ignore a stray receivedAmount, so the external fee is re-checked
  // here against the leg it actually nets from.
  const crossCurrency = from.currency !== to.currency
  if (crossCurrency && !body.receivedAmount) {
    throw createError({ statusCode: 400, statusMessage: 'Received amount is required when currencies differ' })
  }
  const destinationAmount = crossCurrency ? body.receivedAmount! : body.amount
  if (body.externalFee && body.externalFee >= destinationAmount) {
    throw createError({ statusCode: 400, statusMessage: 'External fee must be less than the received amount' })
  }
  return { from, to, destinationAmount }
}

/**
 * Both legs of a transfer plus each leg's fee row, scoped to the user. 404s
 * unless the full pair exists. The INTERNAL fee hangs off the source (EXPENSE)
 * leg and the EXTERNAL fee off the destination (INCOME) leg — the split written
 * by transfers/index.post.ts.
 */
export async function loadTransfer(userId: string, transferId: string) {
  const legs = await db.query.transactions.findMany({
    where: (tx, { and, eq }) => and(eq(tx.transferId, transferId), eq(tx.userId, userId)),
  })
  const expense = legs.find(l => l.type === 'EXPENSE')
  const income = legs.find(l => l.type === 'INCOME')
  if (!expense || !income) throw createError({ statusCode: 404, statusMessage: 'Transfer not found' })

  const fees = await db.query.transactions.findMany({
    where: (tx, { and, eq, inArray }) => and(eq(tx.userId, userId), inArray(tx.feeOfId, [expense.id, income.id])),
    columns: { id: true, feeOfId: true, feeKind: true, amount: true },
  })
  return {
    expense,
    income,
    internalFee: fees.find(f => f.feeOfId === expense.id && f.feeKind === 'INTERNAL'),
    externalFee: fees.find(f => f.feeOfId === income.id && f.feeKind === 'EXTERNAL'),
  }
}
