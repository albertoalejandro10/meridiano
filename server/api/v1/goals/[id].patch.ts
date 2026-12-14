import { db, schema } from '@nuxthub/db'
import { and, eq } from 'drizzle-orm'
import { goalUpdateSchema } from '~~/shared/schemas'

export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const id = getRouterParam(event, 'id')!
  const body = await readValidatedBody(event, goalUpdateSchema.parse)

  const { targetAmount, startDate, targetDate, accountIds, ...rest } = body

  // Target is rounded to its currency's precision; a partial update may not
  // carry one, so fall back to the currency already on the goal.
  let currency = rest.currency
  if (targetAmount !== undefined && !currency) {
    const current = await db.query.goals.findFirst({
      columns: { currency: true },
      where: (g, { and, eq }) => and(eq(g.id, id), eq(g.userId, userId)),
    })
    if (!current) throw createError({ statusCode: 404, statusMessage: 'Goal not found' })
    currency = current.currency
  }

  const data = {
    ...rest,
    ...(targetAmount !== undefined && { targetAmount: toAmount(targetAmount, currency!) }),
    ...(startDate !== undefined && { startDate: toDateStr(startDate) }),
    ...(targetDate !== undefined && { targetDate: targetDate === null ? null : toDateStr(targetDate) }),
  }
  assertNotEmpty(data, accountIds)

  const goal = await db.transaction(async (tx) => {
    let current: typeof schema.goals.$inferSelect | undefined
    if (Object.keys(data).length > 0) {
      const [updated] = await tx
        .update(schema.goals)
        .set(data)
        .where(and(eq(schema.goals.id, id), eq(schema.goals.userId, userId)))
        .returning()
      current = updated
    }
    else {
      current = await tx.query.goals.findFirst({
        where: (g, { and, eq }) => and(eq(g.id, id), eq(g.userId, userId)),
      })
    }
    if (!current) throw createError({ statusCode: 404, statusMessage: 'Goal not found' })

    if (accountIds !== undefined) {
      await replaceGoalAccounts(tx, userId, current.id, accountIds, current.currency)
    }
    return current
  })

  return goal
})
