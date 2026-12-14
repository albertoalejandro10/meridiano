import { db, schema } from '@nuxthub/db'
import { transactionSchema } from '~~/shared/schemas'

export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const body = await readValidatedBody(event, transactionSchema.parse)

  const account = await db.query.accounts.findFirst({
    where: (a, { and, eq }) => and(eq(a.id, body.accountId), eq(a.userId, userId)),
  })
  if (!account) throw createError({ statusCode: 404, statusMessage: 'Account not found' })
  if (body.categoryId) await requireOwnCategory(userId, body.categoryId)
  if (body.recurringId) await requireOwnRecurring(userId, body.recurringId, account.currency)

  const { accountId: _accountId, ...input } = body
  // Rules only matter when they could fill a category; skip the query otherwise.
  const rules = !body.categoryId && body.description ? await getActiveRules(userId) : []
  const feesCategoryId = (body.internalFee || body.externalFee) ? await ensureFeesCategory(userId) : null
  const { id, rows } = buildTransactionRows(userId, account, input, { rules, feesCategoryId })
  await db.insert(schema.transactions).values(rows)

  return db.query.transactions.findFirst({
    where: (tx, { eq }) => eq(tx.id, id),
    with: { account: true, category: true },
  })
})
