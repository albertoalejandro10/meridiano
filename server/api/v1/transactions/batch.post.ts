import { db, schema } from '@nuxthub/db'
import { transactionBatchSchema } from '~~/shared/schemas'

// Batch entry: many plain incomes/expenses on one account in one request.
// One multi-row INSERT, so the batch lands whole or not at all — a catch-up
// session never ends half-saved. Rows go through the same builder as single
// create, so rounding, dates and rule auto-categorization are identical.
export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const { accountId, rows } = await readValidatedBody(event, transactionBatchSchema.parse)

  const account = await db.query.accounts.findFirst({
    where: (a, { and, eq }) => and(eq(a.id, accountId), eq(a.userId, userId)),
  })
  if (!account) throw createError({ statusCode: 404, statusMessage: 'Account not found' })

  // A category picked on many rows is checked once.
  const categoryIds = new Set(rows.map(r => r.categoryId).filter((id): id is string => !!id))
  for (const categoryId of categoryIds) await requireOwnCategory(userId, categoryId)

  const rules = rows.some(r => !r.categoryId && r.description) ? await getActiveRules(userId) : []
  const inserts = rows.flatMap(row => buildTransactionRows(userId, account, row, { rules, feesCategoryId: null }).rows)
  await db.insert(schema.transactions).values(inserts)

  return { created: rows.length }
})
