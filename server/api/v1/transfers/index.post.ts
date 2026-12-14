import { db, schema } from '@nuxthub/db'
import { transferSchema } from '~~/shared/schemas'

export default defineEventHandler(async (event) => {
  const userId = event.context.userId
  const body = await readValidatedBody(event, transferSchema.parse)

  const { from, to, destinationAmount } = await resolveTransferAccounts(userId, body)

  // A transfer is a linked pair: an EXPENSE on the source + an INCOME on the
  // destination sharing a transferId, so per-account balances work unchanged.
  const transferId = crypto.randomUUID()
  const expenseId = crypto.randomUUID()
  const incomeId = crypto.randomUUID()
  const date = toDateStr(body.date)
  // Each leg is rounded to its OWN account's precision — on a USD → BTC
  // transfer the sent amount keeps 2 decimals and the received one keeps 8.
  const amount = toAmount(body.amount, from.currency)
  const description = body.description ?? null

  const rows: (typeof schema.transactions.$inferInsert)[] = [
    { id: expenseId, userId, accountId: from.id, transferId, type: 'EXPENSE', amount, currency: from.currency, date, description },
    { id: incomeId, userId, accountId: to.id, transferId, type: 'INCOME', amount: toAmount(destinationAmount, to.currency), currency: to.currency, date, description },
  ]
  // The internal fee is what the source platform charges to send: an EXPENSE on
  // the source, on top of the amount, linked to the EXPENSE leg. The external
  // fee is lost in transit: an EXPENSE on the destination linked to the INCOME
  // leg, so it nets amount − externalFee. transferId stays NULL on both so
  // they count as real expenses.
  const feesCategoryId = (body.internalFee || body.externalFee) ? await ensureFeesCategory(userId) : null
  if (body.internalFee) {
    rows.push({
      userId,
      accountId: from.id,
      categoryId: feesCategoryId,
      type: 'EXPENSE',
      amount: toAmount(body.internalFee, from.currency),
      currency: from.currency,
      date,
      description: 'Internal transfer fee',
      feeOfId: expenseId,
      feeKind: 'INTERNAL',
    })
  }
  if (body.externalFee) {
    rows.push({
      userId,
      accountId: to.id,
      categoryId: feesCategoryId,
      type: 'EXPENSE',
      amount: toAmount(body.externalFee, to.currency),
      currency: to.currency,
      date,
      description: 'External transfer fee',
      feeOfId: incomeId,
      feeKind: 'EXTERNAL',
    })
  }
  // One multi-row insert is atomic; FKs are checked at statement end, so the
  // fee row may reference the income leg created in the same statement.
  await db.insert(schema.transactions).values(rows)

  return { ok: true, transferId }
})
