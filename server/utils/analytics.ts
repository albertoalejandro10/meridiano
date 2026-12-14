import { db, schema } from '@nuxthub/db'
import { and, count, desc, eq, exists, gte, inArray, isNotNull, isNull, lte, ne, notInArray, or, sql, sum } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import { subMonths } from 'date-fns'
import type { AccountType, TransactionType } from '~~/shared/schemas'
import { isLiabilityType } from '~~/shared/schemas'
import { fiatCurrencies } from '~~/shared/currencies'

/**
 * The categorized income/spending rows. Two kinds of row move a balance without
 * being money earned or spent, and both are left out:
 * - transfer legs — money moving between the user's own accounts;
 * - reconciliation adjustments — a correction to the books. One batch of
 *   reconciles can write thousands in "income" on one account and "spending"
 *   on another when the real story was an unrecorded move between them.
 * Both still count in balances and net worth; only the flow figures skip them.
 * Used where a row needs a category (spending by category, fee drag's income).
 */
export function isFlowRow(t: typeof schema.transactions): SQL {
  const c = schema.categories
  const adjustmentIds = db.select({ id: c.id }).from(c).where(eq(c.slug, adjustmentCategory.slug))
  return and(isNull(t.transferId), or(isNull(t.categoryId), notInArray(t.categoryId, adjustmentIds)))!
}

/**
 * A transfer leg whose pair is in a *different fiat* currency (USD → VES).
 * Each fiat currency is its own cashflow world — the app never sums across
 * them — so money converted out of USD is spent as far as the USD books go
 * (VES is where it gets spent), and arrives as income on the VES side. The FX
 * rate actually obtained lives in the pair, so no rate history is needed.
 * Crypto legs stay out: coins are valued into USD, so a USD → BTC buy is a
 * move within one world, not money leaving it.
 */
export function isFiatExchangeLeg(t: typeof schema.transactions): SQL {
  const fiat = [...fiatCurrencies]
  const pair = alias(schema.transactions, 'pair')
  return and(
    isNotNull(t.transferId),
    inArray(t.currency, fiat),
    exists(db.select({ one: sql`1` }).from(pair).where(and(
      eq(pair.transferId, t.transferId),
      ne(pair.id, t.id),
      ne(pair.currency, t.currency),
      inArray(pair.currency, fiat),
    ))),
  )!
}

/**
 * What the cashflow figures (income vs expenses, savings rate, goal pace)
 * count: the categorized flows plus fiat currency exchanges.
 */
export function isCashflowRow(t: typeof schema.transactions): SQL {
  return or(isFlowRow(t), isFiatExchangeLeg(t))!
}

// 'yyyy-MM' month bucket for grouping transactions in SQL. The date column is a
// pg `date`, so to_char is exact (no timezone involved).
export function monthExpr(t: typeof schema.transactions) {
  return sql<string>`to_char(${t.date}, 'YYYY-MM')`
}

/** The last `n` 'yyyy-MM' labels ending at the current month, oldest first (UTC). */
export function lastMonths(n: number): string[] {
  const now = new Date()
  return Array.from({ length: n }, (_, i) => toDateStr(subMonths(now, n - 1 - i)).slice(0, 7))
}

/** First/last day of a 'yyyy-MM' month as 'yyyy-MM-dd' bounds for date-column filters. */
export function monthBounds(month: string): { from: string, to: string } {
  const [year, mon] = month.split('-').map(Number) as [number, number]
  // Day 0 of the next month = last day of this month; UTC to match toDateStr.
  const lastDay = new Date(Date.UTC(year, mon, 0)).getUTCDate()
  return { from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, '0')}` }
}

// Chart buckets for the net-worth-by-type breakdown. Coarser than the 9 account
// types (a stacked chart with 9 series is unreadable) but finer than asset/liability.
export const netWorthGroups = ['cash', 'investments', 'property', 'liabilities'] as const
export type NetWorthGroup = (typeof netWorthGroups)[number]

export function netWorthGroupOf(type: AccountType): NetWorthGroup {
  if (isLiabilityType(type)) return 'liabilities'
  if (type === 'CASH') return 'cash'
  if (type === 'INVESTMENT' || type === 'CRYPTO') return 'investments'
  return 'property' // PROPERTY, VEHICLE, OTHER_ASSET
}

export interface CashflowRow {
  month: string
  currency: string
  income: number
  expenses: number
  net: number
  savingsRate: number | null
}

/**
 * Monthly income vs expenses (and the savings rate they imply) per currency,
 * over the trailing `monthsCount` window. Transfers are excluded — moving
 * money between own accounts is neither income nor spending; fee rows stay in.
 * Zero-fills every month of the window for each present currency.
 * Shared by the cashflow endpoint and the AI digest context (server/utils/digest.ts).
 */
export async function computeCashflow(userId: string, monthsCount: number): Promise<CashflowRow[]> {
  const months = lastMonths(monthsCount)
  const t = schema.transactions
  const month = monthExpr(t)
  const sums = await db
    .select({ month, currency: t.currency, type: t.type, total: sum(t.amount) })
    .from(t)
    .where(and(eq(t.userId, userId), gte(t.date, `${months[0]}-01`), isCashflowRow(t)))
    .groupBy(month, t.currency, t.type)

  const byKey = new Map<string, { income: number, expenses: number }>()
  const currencies = new Set<string>()
  for (const s of sums) {
    currencies.add(s.currency)
    const key = `${s.month}:${s.currency}`
    const entry = byKey.get(key) ?? { income: 0, expenses: 0 }
    entry[s.type === 'INCOME' ? 'income' : 'expenses'] += Number(s.total ?? 0)
    byKey.set(key, entry)
  }

  return [...currencies].flatMap(currency => months.map((m) => {
    const entry = byKey.get(`${m}:${currency}`) ?? { income: 0, expenses: 0 }
    const net = entry.income - entry.expenses
    return {
      month: m,
      currency,
      income: entry.income,
      expenses: entry.expenses,
      net,
      savingsRate: entry.income > 0 ? net / entry.income : null,
    }
  }))
}

/**
 * computeCashflow's rows with crypto folded into USD (see foldToUsd). Kept
 * outside computeCashflow because its zero-fill runs once per present currency,
 * so it has to finish before two currencies become one. Shared by the cashflow
 * endpoint, the AI digest and the chat's cashflow tool.
 */
export function foldCashflowToUsd(rows: CashflowRow[], rates: Record<string, number>): CashflowRow[] {
  return foldToUsd(rows, rates, {
    key: r => r.month,
    money: ['income', 'expenses', 'net'],
    // A ratio can't be summed — recompute it from the merged totals.
    finalize: r => ({ ...r, savingsRate: r.income > 0 ? r.net / r.income : null }),
  })
}

export interface SpendingTotalRow {
  currency: string
  categoryId: string | null
  name: string | null
  slug: string | null
  icon: string | null
  total: number
  count: number
}

/**
 * Per-category totals for one month and one transaction type. Shared by the
 * spending endpoint (called three times: current/prev-month/prev-year) and the
 * AI digest context.
 */
export async function computeSpendingTotals(userId: string, month: string, type: TransactionType): Promise<SpendingTotalRow[]> {
  const { from, to } = monthBounds(month)
  const t = schema.transactions
  const rows = await db
    .select({
      currency: t.currency,
      categoryId: t.categoryId,
      name: schema.categories.name,
      slug: schema.categories.slug,
      icon: schema.categories.icon,
      total: sum(t.amount),
      count: count(),
    })
    .from(t)
    .leftJoin(schema.categories, eq(t.categoryId, schema.categories.id))
    // Transfer legs and reconciliation adjustments aren't income/spending.
    // Fiat exchanges count in cashflow, but they have no category to break down.
    .where(and(eq(t.userId, userId), eq(t.type, type), isFlowRow(t), gte(t.date, from), lte(t.date, to)))
    .groupBy(t.currency, t.categoryId, schema.categories.name, schema.categories.slug, schema.categories.icon)
    .orderBy(desc(sum(t.amount)))

  return rows.map(r => ({ ...r, total: Number(r.total ?? 0) }))
}
