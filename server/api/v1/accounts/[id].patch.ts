import { db, schema } from '@nuxthub/db'
import { and, eq } from 'drizzle-orm'
import { accountUpdateSchema } from '~~/shared/schemas'

export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const id = getRouterParam(event, 'id')!
  const body = await readValidatedBody(event, accountUpdateSchema.parse)

  const { initialBalance, ...rest } = body

  // The balance is rounded to its currency's precision, which a partial update
  // may not carry — fall back to the currency already on the account.
  let currency = body.currency
  if (initialBalance !== undefined && !currency) {
    const current = await db.query.accounts.findFirst({
      columns: { currency: true },
      where: (a, { and, eq }) => and(eq(a.id, id), eq(a.userId, userId)),
    })
    if (!current) throw createError({ statusCode: 404, statusMessage: 'Account not found' })
    currency = current.currency
  }

  const data = {
    ...rest,
    ...(initialBalance !== undefined && { initialBalance: toAmount(initialBalance, currency!) }),
  }
  assertNotEmpty(data)

  const [account] = await db
    .update(schema.accounts)
    .set(data)
    .where(and(eq(schema.accounts.id, id), eq(schema.accounts.userId, userId)))
    .returning()
  if (!account) throw createError({ statusCode: 404, statusMessage: 'Account not found' })

  return account
})
