// Monthly bills: everything about a month is derived from the bill's linked
// payments (transactions with recurringId set) — nothing is stored per month.
// Months are 'yyyy-MM' strings, so lexicographic order is chronological.

export interface BillPayment {
  id: string
  accountId: string
  date: string
  amount: number
  currency: string
  description: string | null
}

export interface BillLike {
  amount: number | null
  startDate: string
  endDate: string | null
  enabled: boolean
  payments: BillPayment[]
}

// One month of a bill's history: a bill paid in two parts counts once, summed.
export interface BillMonthTotal {
  month: string
  amount: number
  payments: BillPayment[]
}

// Payments grouped by month, newest first. Payments arrive newest first from
// the API, so each month's list keeps that order.
export function billMonthTotals(payments: BillPayment[]): BillMonthTotal[] {
  const byMonth = new Map<string, BillMonthTotal>()
  for (const payment of payments) {
    const month = payment.date.slice(0, 7)
    let entry = byMonth.get(month)
    if (!entry) {
      entry = { month, amount: 0, payments: [] }
      byMonth.set(month, entry)
    }
    entry.amount += payment.amount
    entry.payments.push(payment)
  }
  return [...byMonth.values()].sort((a, b) => b.month.localeCompare(a.month))
}

// Relative change from `previous` to `current` (0.18 = +18%); null when there
// is nothing to compare against.
export function relativeChange(current: number | null | undefined, previous: number | null | undefined): number | null {
  if (current == null || previous == null || previous === 0) return null
  return (current - previous) / previous
}

export interface BillMonthStatus {
  // Within the bill's start/end months (pausing is separate — see `enabled`).
  applies: boolean
  paid: boolean
  // Σ of this month's payments (0 when unpaid).
  paidAmount: number
  paymentsInMonth: BillPayment[]
  // The latest paid month *before* this one — what "last time" means here.
  previous: BillMonthTotal | null
  // What this month is expected to cost: the last real payment beats the
  // estimate, because prices drift (VES especially). Null = no way to tell.
  expected: number | null
  // What this month's payment did vs the previous paid month. Null while
  // unpaid — the expectation *is* the previous amount, so there's no change yet.
  changePct: number | null
}

export function billMonthStatus(bill: BillLike, month: string): BillMonthStatus {
  const totals = billMonthTotals(bill.payments)
  const current = totals.find(t => t.month === month) ?? null
  const previous = totals.find(t => t.month < month) ?? null
  const applies = bill.startDate.slice(0, 7) <= month && (!bill.endDate || month <= bill.endDate.slice(0, 7))
  const expected = previous?.amount ?? bill.amount
  return {
    applies,
    paid: !!current,
    paidAmount: current?.amount ?? 0,
    paymentsInMonth: current?.payments ?? [],
    previous,
    expected,
    changePct: current ? relativeChange(current.amount, previous?.amount) : null,
  }
}

// The date a Pay action prefills: today for the current month, otherwise the
// bill's anchor day clamped into the viewed month (catching up on October in
// November shouldn't date the payment in November).
export function billPayDate(bill: Pick<BillLike, 'startDate'>, month: string, currentMonth: string): string {
  if (month === currentMonth) return toISODate(new Date())
  const [year, monthNumber] = month.split('-').map(Number) as [number, number]
  const lastDay = new Date(year, monthNumber, 0).getDate()
  const day = Math.min(Number(bill.startDate.slice(8, 10)) || 1, lastDay)
  return `${month}-${String(day).padStart(2, '0')}`
}
