import type { TransactionType } from './schemas'

// Pure rule matching, shared so the client can preview the exact category the
// server will fill in (batch entry shows it as a suggestion while you type).
// Loading the rules is server-only — see getActiveRules in server/utils/rules.ts.

export interface CategorizationRule {
  keyword: string
  categoryId: string
  // The category's optional type: a typed category only fires on transactions
  // of that type (mirrors how the transaction modal filters category options).
  categoryType: TransactionType | null
}

// First match wins: case-insensitive "description contains keyword".
// Returns the matched categoryId, or null when nothing applies.
export function matchCategory(
  description: string | null | undefined,
  txType: TransactionType,
  rules: CategorizationRule[],
): string | null {
  if (!description) return null
  const haystack = description.toLowerCase()
  for (const rule of rules) {
    if (rule.categoryType && rule.categoryType !== txType) continue
    if (haystack.includes(rule.keyword.toLowerCase())) return rule.categoryId
  }
  return null
}
