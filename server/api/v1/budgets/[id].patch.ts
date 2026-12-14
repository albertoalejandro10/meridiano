import { db, schema } from '@nuxthub/db'
import { and, eq } from 'drizzle-orm'
import { budgetUpdateSchema } from '~~/shared/schemas'

export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const id = getRouterParam(event, 'id')!
  const body = await readValidatedBody(event, budgetUpdateSchema.parse)

  const { amount, categoryId, ...rest } = body

  // A partial update may not carry a currency — fall back to the budget's own.
  let currency = rest.currency
  if (amount !== undefined && !currency) {
    const current = await db.query.budgets.findFirst({
      columns: { currency: true },
      where: (b, { and, eq }) => and(eq(b.id, id), eq(b.userId, userId)),
    })
    if (!current) throw createError({ statusCode: 404, statusMessage: 'Budget not found' })
    currency = current.currency
  }

  const data = {
    ...rest,
    ...(amount !== undefined && { amount: toAmount(amount, currency!) }),
    ...(categoryId !== undefined && { categoryId }),
  }
  assertNotEmpty(data)
  if (categoryId !== undefined) await requireOwnCategory(userId, categoryId)

  const [budget] = await db
    .update(schema.budgets)
    .set(data)
    .where(and(eq(schema.budgets.id, id), eq(schema.budgets.userId, userId)))
    .returning()
  if (!budget) throw createError({ statusCode: 404, statusMessage: 'Budget not found' })

  return budget
})
