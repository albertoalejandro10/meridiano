import { db, schema } from '@nuxthub/db'
import { and, eq } from 'drizzle-orm'
import { transactionUpdateSchema } from '~~/shared/schemas'

export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const id = getRouterParam(event, 'id')!
  const body = await readValidatedBody(event, transactionUpdateSchema.parse)

  // Transfer legs are a linked pair — editing one side would desync the other,
  // so a transfer is edited as a whole through PATCH /api/v1/transfers/:transferId.
  const existing = await db.query.transactions.findFirst({
    where: (tx, { and, eq }) => and(eq(tx.id, id), eq(tx.userId, userId)),
  })
  if (!existing) throw createError({ statusCode: 404, statusMessage: 'Transaction not found' })
  if (existing.transferId) {
    throw createError({ statusCode: 400, statusMessage: 'Transfer legs are edited together via /api/v1/transfers/:transferId' })
  }
  // Fee rows stay editable as ordinary expenses, but can't nest a fee of their own.
  if (existing.feeOfId && (body.internalFee !== undefined || body.externalFee !== undefined)) {
    throw createError({ statusCode: 400, statusMessage: 'A fee cannot have its own fee' })
  }

  if (body.categoryId) await requireOwnCategory(userId, body.categoryId)

  let currency
  if (body.accountId) {
    const account = await db.query.accounts.findFirst({
      where: (a, { and, eq }) => and(eq(a.id, body.accountId!), eq(a.userId, userId)),
    })
    if (!account) throw createError({ statusCode: 404, statusMessage: 'Account not found' })
    currency = account.currency
  }
  // Linking checks against the currency the row will have after this update.
  // A fee row is part of its parent's payment, never one of its own.
  if (body.recurringId) {
    if (existing.feeOfId) throw createError({ statusCode: 400, statusMessage: 'A fee cannot be a bill payment' })
    await requireOwnRecurring(userId, body.recurringId, currency ?? existing.currency)
  }
  // Moving a linked payment into another currency means it no longer pays
  // that bill (bills are paid in their own currency) — drop the link.
  else if (body.recurringId === undefined && existing.recurringId && currency && currency !== existing.currency) {
    body.recurringId = null
  }

  // The fees are not columns — they drive the linked fee rows below.
  const { amount, date, internalFee, externalFee, ...rest } = body
  const data = {
    ...rest,
    // Moving the transaction to another account can change its currency, and
    // with it the precision the amount is rounded to.
    ...(amount !== undefined && { amount: toAmount(amount, currency ?? existing.currency) }),
    ...(date !== undefined && { date: toDateStr(date) }),
    ...(currency && { currency }),
  }
  assertNotEmpty(data, internalFee, externalFee)

  const feeRows = existing.feeOfId
    ? []
    : await db.query.transactions.findMany({
        where: (tx, { eq }) => eq(tx.feeOfId, id),
        columns: { id: true, feeKind: true },
      })
  const internalRow = feeRows.find(r => r.feeKind === 'INTERNAL')
  const externalRow = feeRows.find(r => r.feeKind === 'EXTERNAL')
  // Resolve outside the transaction — a stray category on a rollback is harmless.
  const needsCategory = (internalFee && !internalRow) || (externalFee && !externalRow)
  const feeCategoryId = needsCategory ? await ensureFeesCategory(userId) : null

  await db.transaction(async (tx) => {
    let parent = existing
    if (Object.keys(data).length > 0) {
      const [updated] = await tx
        .update(schema.transactions)
        .set(data)
        .where(and(eq(schema.transactions.id, id), eq(schema.transactions.userId, userId)))
        .returning()
      if (!updated) throw createError({ statusCode: 404, statusMessage: 'Transaction not found' })
      parent = updated
    }

    // Fee rows follow their parent's account/date so they never drift.
    const sync = { accountId: parent.accountId, currency: parent.currency, date: parent.date }
    const shared = { userId, parentId: id, sync, categoryId: feeCategoryId }
    await applyFee(tx, { ...shared, kind: 'INTERNAL', fee: internalFee, feeRow: internalRow, description: 'Internal fee' })
    await applyFee(tx, { ...shared, kind: 'EXTERNAL', fee: externalFee, feeRow: externalRow, description: 'External fee' })
  })

  return db.query.transactions.findFirst({
    where: (tx, { eq }) => eq(tx.id, id),
    with: { account: true, category: true },
  })
})
