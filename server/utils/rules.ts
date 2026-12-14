import { db } from '@nuxthub/db'
import type { CategorizationRule } from '~~/shared/rules'

// Enabled rules in priority order (lower first), ready for matchCategory
// (pure, in shared/rules.ts so the client can preview matches too).
// Loaded once per request/batch — matching itself is a pure in-memory loop.
export async function getActiveRules(userId: string): Promise<CategorizationRule[]> {
  const rules = await db.query.transactionRules.findMany({
    where: (r, { and, eq }) => and(eq(r.userId, userId), eq(r.enabled, true)),
    orderBy: (r, { asc }) => [asc(r.priority)],
    columns: { keyword: true, categoryId: true },
    with: { category: { columns: { type: true } } },
  })
  return rules.map(r => ({
    keyword: r.keyword,
    categoryId: r.categoryId,
    categoryType: r.category.type,
  }))
}
