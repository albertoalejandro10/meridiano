import { db, schema } from '@nuxthub/db'
import { eq } from 'drizzle-orm'

// A Drizzle transaction handle (same query API as `db`).
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

type Row = typeof schema.transactions.$inferSelect

export interface ApplyFeeOptions {
  userId: string
  // The transaction the fee belongs to (a plain transaction, or a transfer leg).
  parentId: string
  kind: 'INTERNAL' | 'EXTERNAL'
  // undefined = untouched, null/0 = remove, a value = set.
  fee: number | null | undefined
  // The parent's existing fee row of this kind, if any.
  feeRow: { id: string } | undefined
  // Fee rows follow their parent's account/date so they never drift.
  sync: Pick<Row, 'accountId' | 'currency' | 'date'>
  // Only used when a new fee row is inserted.
  categoryId: string | null
  description: string
}

/**
 * Bring one of a parent's fee rows in line with the requested fee — update it,
 * insert it, or delete it. Shared by the transaction and transfer PATCHes so
 * both treat fee rows identically.
 */
export async function applyFee(tx: Tx, { userId, parentId, kind, fee, feeRow, sync, categoryId, description }: ApplyFeeOptions): Promise<void> {
  if (fee === undefined) {
    // Fee untouched — keep an existing fee row attached to the parent.
    if (feeRow) await tx.update(schema.transactions).set(sync).where(eq(schema.transactions.id, feeRow.id))
  }
  else if (!fee) {
    // null/0 — remove the fee.
    if (feeRow) await tx.delete(schema.transactions).where(eq(schema.transactions.id, feeRow.id))
  }
  else if (feeRow) {
    await tx
      .update(schema.transactions)
      .set({ ...sync, amount: toAmount(fee, sync.currency) })
      .where(eq(schema.transactions.id, feeRow.id))
  }
  else {
    await tx.insert(schema.transactions).values({
      userId,
      ...sync,
      type: 'EXPENSE',
      amount: toAmount(fee, sync.currency),
      categoryId,
      description,
      feeOfId: parentId,
      feeKind: kind,
    })
  }
}
