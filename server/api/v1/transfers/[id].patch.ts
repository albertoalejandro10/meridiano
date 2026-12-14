import { db, schema } from '@nuxthub/db'
import { and, eq } from 'drizzle-orm'
import { transferSchema } from '~~/shared/schemas'

// Edit a transfer as the pair it is. The body is the full form, as on create,
// and both legs plus their fee rows are rewritten in place, so the ids (and
// the order the list sorts them in) don't change. Keyed by transferId.
export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const transferId = getRouterParam(event, 'id')!
  const body = await readValidatedBody(event, transferSchema.parse)

  const { expense, income, internalFee: internalRow, externalFee: externalRow } = await loadTransfer(userId, transferId)
  const { from, to, destinationAmount } = await resolveTransferAccounts(userId, body, [expense.accountId, income.accountId])

  const date = toDateStr(body.date)
  const description = body.description ?? null
  // Resolve outside the transaction — a stray category on a rollback is harmless.
  const needsCategory = (body.internalFee && !internalRow) || (body.externalFee && !externalRow)
  const feeCategoryId = needsCategory ? await ensureFeesCategory(userId) : null

  await db.transaction(async (tx) => {
    // Each leg is rounded to its OWN account's precision, as on create.
    await tx
      .update(schema.transactions)
      .set({ accountId: from.id, currency: from.currency, amount: toAmount(body.amount, from.currency), date, description })
      .where(and(eq(schema.transactions.id, expense.id), eq(schema.transactions.userId, userId)))
    await tx
      .update(schema.transactions)
      .set({ accountId: to.id, currency: to.currency, amount: toAmount(destinationAmount, to.currency), date, description })
      .where(and(eq(schema.transactions.id, income.id), eq(schema.transactions.userId, userId)))

    // Full replacement: a fee the form cleared arrives as null/0 and is removed.
    // The internal fee stays on the source leg, the external on the destination.
    await applyFee(tx, {
      userId,
      parentId: expense.id,
      kind: 'INTERNAL',
      fee: body.internalFee ?? null,
      feeRow: internalRow,
      sync: { accountId: from.id, currency: from.currency, date },
      categoryId: feeCategoryId,
      description: 'Internal transfer fee',
    })
    await applyFee(tx, {
      userId,
      parentId: income.id,
      kind: 'EXTERNAL',
      fee: body.externalFee ?? null,
      feeRow: externalRow,
      sync: { accountId: to.id, currency: to.currency, date },
      categoryId: feeCategoryId,
      description: 'External transfer fee',
    })
  })

  return { ok: true, transferId }
})
