import { db } from '@nuxthub/db'
import { tool } from 'ai'
import { z } from 'zod'
import { isLiabilityType } from '~~/shared/schemas'

/**
 * A tool's output is fed straight back into the *next* step's prompt, where the
 * AI SDK validates it against a JSON-only `ModelMessage` schema. Drizzle rows
 * carry `Date` objects (`createdAt`/`updatedAt`/…), which fail that check and
 * abort the whole turn the moment the first tool returns — the user only ever
 * sees "Could not finish that response", and the logged prompt looks innocent
 * because the logger prints Dates as ISO strings. Round-tripping through JSON
 * gives the model the same ISO strings for real. Cheap: these payloads are a
 * few KB.
 */
function jsonSafe<T>(value: T): unknown {
  return JSON.parse(JSON.stringify(value))
}

/**
 * Read-only financial-query tools for the AI chat (Phase 4 — see
 * docs/AI_FEATURES.md). Every tool closes over `userId` captured here, never
 * accepting it as a model-supplied input — the same scoping rule every
 * /api/v1 handler follows, applied to tool calls too.
 *
 * Crypto is valued into USD at today's spot exactly as the dashboard, analytics
 * and the digest do (server/utils/valuation.ts), so the chat can never quote a
 * figure those pages disagree with. Goals are the exception, as everywhere:
 * a goal and its linked accounts share one currency, so they stay native.
 */
export function buildChatTools(userId: string) {
  return {
    get_account_balances: tool({
      description: 'Get the user\'s open accounts with their current derived balances. Each row is an asset or a liability; a liability\'s balance is the positive amount owed. Use this for questions about net worth, individual account balances, or what accounts the user has.',
      inputSchema: z.object({}),
      execute: async () => {
        const [accounts, rates] = await Promise.all([accountsWithBalance(userId), usdRates()])
        // Archived accounts (a sold asset, a closed card) have left the books;
        // the dashboard leaves them out of net worth too. Only the columns the
        // model can use go out — the rest is ids and bookkeeping it would just
        // pay tokens to read past.
        return jsonSafe(accounts.filter(a => !a.archived).map((account) => {
          const row = {
            name: account.name,
            type: account.type,
            kind: isLiabilityType(account.type) ? 'liability' : 'asset',
            currency: account.currency,
            balance: account.balance,
            lastTransactionDate: account.lastTransactionDate,
          }
          const factor = usdFactor(account.currency, rates)
          if (factor == null || factor === 1) return row
          // The coin amount rides along so "how much BTC do I have?" still
          // has an answer.
          return {
            ...row,
            currency: 'USD',
            balance: account.balance * factor,
            nativeCurrency: account.currency,
            nativeBalance: account.balance,
          }
        }))
      },
    }),

    get_cashflow: tool({
      description: 'Get monthly income vs. expense totals for the last N months, per currency. Use this for questions about cash flow, savings rate, or income/spending trends over time.',
      inputSchema: z.object({
        months: z.number().int().min(1).max(12).default(3).describe('How many recent months to include'),
      }),
      execute: async ({ months }) => {
        const [rows, rates] = await Promise.all([computeCashflow(userId, months), usdRates()])
        return jsonSafe(foldCashflowToUsd(rows, rates))
      },
    }),

    get_spending_by_category: tool({
      description: 'Get spending (or income) totals broken down by category for a single month. Use this for questions about where money went, top spending categories, or spending in a specific month.',
      inputSchema: z.object({
        month: z.string().regex(/^\d{4}-\d{2}$/).optional().describe('Month as yyyy-MM; defaults to the current month'),
        type: z.enum(['EXPENSE', 'INCOME']).default('EXPENSE'),
      }),
      execute: async ({ month, type }) => {
        const [rows, rates] = await Promise.all([
          computeSpendingTotals(userId, month ?? lastMonths(1)[0]!, type),
          usdRates(),
        ])
        const folded = foldToUsd(rows, rates, {
          key: r => r.categoryId ?? 'none',
          money: ['total'],
          counts: ['count'],
        })
        // Re-ranked: a category's crypto and USD halves only add up after the fold.
        return jsonSafe(folded.sort((a, b) => b.total - a.total))
      },
    }),

    get_recurring_items: tool({
      description: 'Get repeating charges (subscriptions, bills) detected in the user\'s expense history: average amount, cadence, last charge, and next expected date. Use this for questions about subscriptions, recurring bills, or upcoming charges.',
      inputSchema: z.object({}),
      execute: async () => {
        const [items, rates] = await Promise.all([gatherRecurringItems(userId), usdRates()])
        return jsonSafe(items.map(item => valueRecurringItem(item, rates)))
      },
    }),

    get_goals: tool({
      description: 'Get the user\'s savings goals with progress: target amount, amount saved so far (from linked accounts), and recent monthly savings pace. Use this for questions about savings goals or progress toward them.',
      inputSchema: z.object({}),
      execute: async () => {
        const [goals, accounts, netByCurrency] = await Promise.all([
          db.query.goals.findMany({
            where: (g, { eq }) => eq(g.userId, userId),
            orderBy: (g, { asc }) => [asc(g.createdAt)],
            with: { links: true },
          }),
          accountsWithBalance(userId),
          recentMonthlyNetByCurrency(userId),
        ])
        const balanceByAccount = new Map(accounts.map(a => [a.id, a]))
        return jsonSafe(goals.map(goal => enrichGoal(goal, balanceByAccount, netByCurrency)))
      },
    }),
  }
}
