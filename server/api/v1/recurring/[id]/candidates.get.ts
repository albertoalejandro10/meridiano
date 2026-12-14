import { db } from '@nuxthub/db'
import { recurringCandidatesQuerySchema } from '~~/shared/schemas'

// Bills are often paid a little early or late, so the window spills past the
// month on both sides.
const SLACK_DAYS = 7

// Transactions that could be linked to a bill as its payment for `month`:
// same type and currency, not yet linked to any bill, and neither a transfer
// leg nor a fee row (those aren't standalone payments).
export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const id = getRouterParam(event, 'id')!
  const { month } = await getValidatedQuery(event, recurringCandidatesQuerySchema.parse)

  const bill = await db.query.recurringTransactions.findFirst({
    where: (r, { and, eq }) => and(eq(r.id, id), eq(r.userId, userId)),
    with: { account: { columns: { currency: true } } },
  })
  if (!bill) throw createError({ statusCode: 404, statusMessage: 'Recurring payment not found' })

  // Pure UTC arithmetic so toDateStr (UTC) yields the intended days whatever
  // the server's timezone — date-fns' endOfMonth works in local time.
  const [year, monthIndex] = month.split('-').map(Number) as [number, number]
  const DAY = 86_400_000
  const from = toDateStr(new Date(Date.UTC(year, monthIndex - 1, 1) - SLACK_DAYS * DAY))
  // Day 0 of the next month is this month's last day.
  const to = toDateStr(new Date(Date.UTC(year, monthIndex, 0) + SLACK_DAYS * DAY))

  const items = await db.query.transactions.findMany({
    where: (tx, { and, eq, gte, lte, isNull }) => and(
      eq(tx.userId, userId),
      eq(tx.type, bill.type),
      eq(tx.currency, bill.account.currency),
      isNull(tx.recurringId),
      isNull(tx.transferId),
      isNull(tx.feeOfId),
      gte(tx.date, from),
      lte(tx.date, to),
    ),
    columns: { id: true, date: true, amount: true, currency: true, description: true, categoryId: true, accountId: true },
    with: { account: { columns: { name: true } } },
    orderBy: (tx, { desc }) => [desc(tx.date), desc(tx.createdAt)],
    limit: 200,
  })

  return items.map(tx => ({ ...tx, amount: Number(tx.amount) }))
})
