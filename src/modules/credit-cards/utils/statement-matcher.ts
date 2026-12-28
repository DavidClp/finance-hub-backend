import { fromCents } from '../../../shared/utils/money'
import { TransactionRecord } from '../../transactions/repositories/ITransactionsRepository'
import { ParsedStatementItem } from './sicoob-statement.parser'

export const MATCH_TOLERANCE_CENTS = 100 // R$ 1,00

export type StatementMatchReason =
  | 'parcel_amount'
  | 'installment_total'
  | 'single_vs_installment_total'
  | 'combined_installments_sum'

export interface StatementMatch {
  transactionId: string
  description: string
  existingAmount: number
  differenceAmount: number
  reason: StatementMatchReason
  date: Date
  paymentDate: Date
  isInstallment: boolean
  installmentNumber?: number | null
  installmentCount?: number | null
  matchedInstallmentIds?: string[]
  matchedInstallmentTotal?: number
}

interface InstallmentSeries {
  key: string
  description: string
  date: Date
  installmentCount: number
  totalCents: number
  transactions: TransactionRecord[]
}

function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

function normalizeDescriptionKey(description: string): string {
  return description
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function groupInstallmentSeries(transactions: TransactionRecord[]): InstallmentSeries[] {
  const groups = new Map<string, InstallmentSeries>()

  for (const tx of transactions) {
    if (!tx.isInstallment || !tx.installmentCount || tx.installmentCount < 2) continue

    const datePart = tx.date.toISOString().slice(0, 10)
    const key = `${normalizeDescriptionKey(tx.description)}|${datePart}|${tx.installmentCount}`

    const existing = groups.get(key)
    if (existing) {
      existing.totalCents += tx.amount
      existing.transactions.push(tx)
    } else {
      groups.set(key, {
        key,
        description: tx.description,
        date: tx.date,
        installmentCount: tx.installmentCount,
        totalCents: tx.amount,
        transactions: [tx],
      })
    }
  }

  return Array.from(groups.values())
}

function sortByScore<T extends { differenceCents: number; priority: number }>(list: T[]): T[] {
  return list.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority
    return a.differenceCents - b.differenceCents
  })
}

export function matchStatementItems(
  items: ParsedStatementItem[],
  existingTransactions: TransactionRecord[],
  toleranceCents = MATCH_TOLERANCE_CENTS,
): Map<string, StatementMatch[]> {
  const expenses = existingTransactions.filter((tx) => tx.type === 'expense')
  const installmentSeries = groupInstallmentSeries(expenses).filter(
    (series) => series.transactions.length >= 2,
  )
  const matchesByTempId = new Map<string, StatementMatch[]>()

  for (const item of items) {
    const itemMonth = monthKey(item.paymentDate)
    const expensesInMonth = expenses.filter((tx) => monthKey(tx.paymentDate) === itemMonth)
    const seriesInMonth = installmentSeries.filter((series) =>
      series.transactions.some((tx) => monthKey(tx.paymentDate) === itemMonth),
    )

    const candidates: Array<StatementMatch & { differenceCents: number; priority: number }> = []
    const seenTransactionIds = new Set<string>()
    const seenSeriesKeys = new Set<string>()
    const seenPairKeys = new Set<string>()

    // 1. Direct parcel/single amount match in the same payment month
    for (const tx of expensesInMonth) {
      const diff = Math.abs(tx.amount - item.amountCents)
      if (diff > toleranceCents) continue

      const installmentMetaMatches =
        item.isInstallment &&
        tx.isInstallment &&
        tx.installmentCount === item.installmentCount &&
        tx.installmentNumber === item.installmentNumber

      const installmentCountMatches =
        item.isInstallment &&
        tx.isInstallment &&
        tx.installmentCount === item.installmentCount

      const priority = installmentMetaMatches ? 0 : installmentCountMatches ? 1 : 2

      seenTransactionIds.add(tx.id)
      candidates.push({
        transactionId: tx.id,
        description: tx.description,
        existingAmount: fromCents(tx.amount),
        differenceAmount: fromCents(diff),
        differenceCents: diff,
        priority,
        reason: 'parcel_amount',
        date: tx.date,
        paymentDate: tx.paymentDate,
        isInstallment: tx.isInstallment,
        installmentNumber: tx.installmentNumber,
        installmentCount: tx.installmentCount,
      })
    }

    // 2. For installment items: compare total (parcel * count) against summed existing series in the same invoice month
    if (item.isInstallment && item.installmentCount && item.totalInstallmentAmountCents) {
      const importedTotalCents = item.totalInstallmentAmountCents

      for (const series of seriesInMonth) {
        const diff = Math.abs(series.totalCents - importedTotalCents)
        if (diff > toleranceCents) continue

        // Skip if we already matched the exact parcel in this series
        if (series.transactions.some((tx) => seenTransactionIds.has(tx.id))) continue
        if (seenSeriesKeys.has(series.key)) continue

        seenSeriesKeys.add(series.key)
        const representative =
          series.transactions.find((tx) => monthKey(tx.paymentDate) === itemMonth) ??
          series.transactions[0]

        candidates.push({
          transactionId: representative.id,
          description: series.description,
          existingAmount: fromCents(representative.amount),
          differenceAmount: fromCents(diff),
          differenceCents: diff,
          priority: series.installmentCount === item.installmentCount ? 1 : 3,
          reason: 'installment_total',
          date: series.date,
          paymentDate: representative.paymentDate,
          isInstallment: true,
          installmentNumber: representative.installmentNumber,
          installmentCount: series.installmentCount,
          matchedInstallmentIds: series.transactions.map((tx) => tx.id),
          matchedInstallmentTotal: fromCents(series.totalCents),
        })
      }

      // 2b. Also compare imported total against single (non-installment) transactions in the same invoice month
      for (const tx of expensesInMonth) {
        if (tx.isInstallment || seenTransactionIds.has(tx.id)) continue
        const diff = Math.abs(tx.amount - importedTotalCents)
        if (diff > toleranceCents) continue

        seenTransactionIds.add(tx.id)
        candidates.push({
          transactionId: tx.id,
          description: tx.description,
          existingAmount: fromCents(tx.amount),
          differenceAmount: fromCents(diff),
          differenceCents: diff,
          priority: 3,
          reason: 'single_vs_installment_total',
          date: tx.date,
          paymentDate: tx.paymentDate,
          isInstallment: false,
          matchedInstallmentTotal: fromCents(importedTotalCents),
        })
      }

      // 2c. Pair of distinct existing installments in the same month with matching parcel/count whose sum matches imported total
      const sameInstallmentPool = expensesInMonth.filter(
        (tx) =>
          tx.isInstallment &&
          tx.installmentCount === item.installmentCount &&
          tx.installmentNumber === item.installmentNumber,
      )

      for (let i = 0; i < sameInstallmentPool.length; i += 1) {
        for (let j = i + 1; j < sameInstallmentPool.length; j += 1) {
          const a = sameInstallmentPool[i]
          const b = sameInstallmentPool[j]
          const pairSum = a.amount + b.amount
          const diff = Math.abs(pairSum - importedTotalCents)
          if (diff > toleranceCents) continue

          const pairKey = [a.id, b.id].sort().join('|')
          if (seenPairKeys.has(pairKey)) continue
          seenPairKeys.add(pairKey)

          candidates.push({
            transactionId: a.id,
            description: `${a.description} + ${b.description}`,
            existingAmount: fromCents(pairSum),
            differenceAmount: fromCents(diff),
            differenceCents: diff,
            priority: 1,
            reason: 'combined_installments_sum',
            date: b.date,
            paymentDate: b.paymentDate,
            isInstallment: true,
            installmentNumber: item.installmentNumber,
            installmentCount: item.installmentCount,
            matchedInstallmentIds: [a.id, b.id],
            matchedInstallmentTotal: fromCents(pairSum),
          })
        }
      }
    } else {
      // 3. For single imported items: compare against the summed total of an existing installment series active in the same month
      for (const series of seriesInMonth) {
        const diff = Math.abs(series.totalCents - item.amountCents)
        if (diff > toleranceCents) continue
        if (seenSeriesKeys.has(series.key)) continue

        seenSeriesKeys.add(series.key)
        const representative =
          series.transactions.find((tx) => monthKey(tx.paymentDate) === itemMonth) ??
          series.transactions[0]

        candidates.push({
          transactionId: representative.id,
          description: series.description,
          existingAmount: fromCents(representative.amount),
          differenceAmount: fromCents(diff),
          differenceCents: diff,
          priority: 3,
          reason: 'installment_total',
          date: series.date,
          paymentDate: representative.paymentDate,
          isInstallment: true,
          installmentNumber: representative.installmentNumber,
          installmentCount: series.installmentCount,
          matchedInstallmentIds: series.transactions.map((tx) => tx.id),
          matchedInstallmentTotal: fromCents(series.totalCents),
        })
      }
    }

    const sorted = sortByScore(candidates).map(
      ({ differenceCents: _d, priority: _p, ...match }) => match,
    )
    matchesByTempId.set(item.tempId, sorted)
  }

  return matchesByTempId
}
