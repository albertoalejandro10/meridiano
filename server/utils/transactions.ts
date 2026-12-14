import type { schema } from '@nuxthub/db'
import type { TransactionInput } from '~~/shared/schemas'
import { type CategorizationRule, matchCategory } from '~~/shared/rules'

type TransactionInsert = typeof schema.transactions.$inferInsert

// What one new income/expense needs once its account is resolved — the shape
// of a single create's body, minus the account (the caller already owns it).
export type NewTransaction = Omit<TransactionInput, 'accountId'>

// Builds the insert rows for one new income/expense: the transaction itself
// plus its optional fee rows. Shared by single create and batch entry so both
// round, date and auto-categorize identically. Ownership checks (account,
// category, bill) stay with the caller — they differ per endpoint.
export function buildTransactionRows(
  userId: string,
  account: { id: string, currency: TransactionInsert['currency'] },
  input: NewTransaction,
  { rules, feesCategoryId }: { rules: CategorizationRule[], feesCategoryId: string | null },
): { id: string, rows: TransactionInsert[] } {
  const { amount, date, internalFee, externalFee, categoryId, ...rest } = input
  const id = crypto.randomUUID()
  const rows: TransactionInsert[] = [{
    ...rest,
    id,
    accountId: account.id,
    // Auto-categorization rules only fill a missing category — an explicit
    // user choice (including "no category" with no description) is never overridden.
    categoryId: categoryId || matchCategory(rest.description, rest.type, rules),
    amount: toAmount(amount, account.currency),
    date: toDateStr(date),
    currency: account.currency,
    userId,
  }]
  // Optional fees: linked EXPENSE rows on the same account (e.g. a receiving
  // fee on an income), removed with their parent via the feeOfId cascade.
  const feeRow = (kind: 'INTERNAL' | 'EXTERNAL', fee: number): TransactionInsert => ({
    userId,
    accountId: account.id,
    categoryId: feesCategoryId,
    type: 'EXPENSE',
    amount: toAmount(fee, account.currency),
    currency: account.currency,
    date: toDateStr(date),
    description: kind === 'INTERNAL' ? 'Internal fee' : 'External fee',
    feeOfId: id,
    feeKind: kind,
  })
  if (internalFee) rows.push(feeRow('INTERNAL', internalFee))
  if (externalFee) rows.push(feeRow('EXTERNAL', externalFee))
  return { id, rows }
}
