import { db } from '@nuxthub/db'
import { subMonths } from 'date-fns'

// How far back each bill's payment history reaches. Enough for the month
// navigator and the price-history trend; older payments still exist as
// ordinary transactions.
const HISTORY_MONTHS = 24

// Bills plus their linked payments in one round-trip. Whether a month is paid,
// what to prefill, and the price trend are all derived client-side from
// `payments` (app/utils/recurring.ts), so switching months never refetches.
export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const since = `${toDateStr(subMonths(new Date(), HISTORY_MONTHS)).slice(0, 7)}-01`

  const templates = await db.query.recurringTransactions.findMany({
    where: (r, { eq }) => eq(r.userId, userId),
    with: {
      account: { columns: { id: true, name: true, currency: true, archived: true } },
      category: { columns: { id: true, name: true, slug: true, icon: true } },
      transactions: {
        where: (tx, { gte }) => gte(tx.date, since),
        columns: { id: true, accountId: true, date: true, amount: true, currency: true, description: true },
        orderBy: (tx, { desc }) => [desc(tx.date), desc(tx.createdAt)],
      },
    },
    orderBy: (r, { asc }) => [asc(r.description)],
  })

  return {
    templates: templates.map(({ transactions, ...t }) => ({
      ...t,
      // numeric comes back as a string; null when no estimate was given.
      amount: t.amount === null ? null : Number(t.amount),
      payments: transactions.map(p => ({ ...p, amount: Number(p.amount) })),
    })),
  }
})
