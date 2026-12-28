import { resolvePaymentDate } from '../../../shared/utils/date'
import { toCents } from '../../../shared/utils/money'

export type StatementSection = 'next_invoice' | 'pending'

export interface ParsedStatementItem {
  tempId: string
  section: StatementSection
  rawDescription: string
  description: string
  amountCents: number
  amount: number
  date: Date
  paymentDate: Date
  isInstallment: boolean
  installmentNumber?: number
  installmentCount?: number
  totalInstallmentAmountCents?: number
}

export interface SkippedStatementItem {
  rawLine: string
  reason: string
  amount?: number
}

export interface ParsedSicoobStatement {
  bank: 'sicoob'
  referenceDate: Date
  cardLastFourDigits: string | null
  declaredTotalCents: number | null
  computedTotalCents: number
  items: ParsedStatementItem[]
  skipped: SkippedStatementItem[]
}

const BRAZILIAN_AMOUNT_RE = /-?\d{1,3}(?:\.\d{3})*,\d{2}/
const TRAILING_AMOUNT_RE = /^(.*?)\s*(-?\d{1,3}(?:\.\d{3})*,\d{2})\s*$/
const ENTRY_START_RE = /^(\d{2})\/(\d{2})(?:\s+(.*))?$/
const HEADER_DATE_RE = /\b(\d{2})\/(\d{2})\/(\d{4})\b/
const CARD_LAST_FOUR_RE = /N[º°o.]?\s*CART[ÃA]O\s*[:.]?\s*[\d*xX\s-]*(\d{4})\b/i
const INSTALLMENT_RE = /\s*-\s*(\d{1,2})\s*\/\s*(\d{1,2})\b/
const PAGE_FOOTER_RE = /^(?:--\s*\d+\s+of\s+\d+\s*--|\d{11}:\s*\d{4}\s+\d{3}\s+\d{4}|p[áa]gina\s+\d+)/i

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim()
}

export function parseBrazilianAmountToCents(raw: string): number {
  const normalized = raw.trim().replace(/\./g, '').replace(',', '.')
  const parsed = Number(normalized)
  if (!Number.isFinite(parsed)) {
    throw new Error(`Valor monetário inválido: ${raw}`)
  }
  return toCents(parsed)
}

function buildUtcDate(year: number, month1Based: number, day: number): Date {
  const daysInMonth = new Date(Date.UTC(year, month1Based, 0)).getUTCDate()
  return new Date(Date.UTC(year, month1Based - 1, Math.min(day, daysInMonth), 12, 0, 0))
}

function resolvePurchaseDate(day: number, month: number, referenceDate: Date): Date {
  const refYear = referenceDate.getUTCFullYear()
  const refMonth = referenceDate.getUTCMonth() + 1
  const year = month > refMonth ? refYear - 1 : refYear
  return buildUtcDate(year, month, day)
}

function resolveStatementPaymentDate(
  purchaseDate: Date,
  referenceDate: Date,
  isInstallment: boolean,
  creditCardNextMonth: boolean,
): Date {
  if (isInstallment) {
    const anchorDate = buildUtcDate(
      referenceDate.getUTCFullYear(),
      referenceDate.getUTCMonth() + 1,
      purchaseDate.getUTCDate(),
    )
    return resolvePaymentDate(anchorDate, 'credit', creditCardNextMonth)
  }

  return resolvePaymentDate(purchaseDate, 'credit', creditCardNextMonth)
}

function parseDescriptionAndInstallment(rawDescription: string): {
  description: string
  isInstallment: boolean
  installmentNumber?: number
  installmentCount?: number
} {
  const collapsed = rawDescription.replace(/\s+/g, ' ').trim()
  const match = collapsed.match(INSTALLMENT_RE)

  if (match) {
    const installmentNumber = Number(match[1])
    const installmentCount = Number(match[2])

    if (
      Number.isInteger(installmentNumber) &&
      Number.isInteger(installmentCount) &&
      installmentNumber >= 1 &&
      installmentCount >= 2 &&
      installmentCount <= 60 &&
      installmentNumber <= installmentCount
    ) {
      const cleaned = collapsed
        .replace(INSTALLMENT_RE, ' ')
        .replace(/\s+/g, ' ')
        .trim()

      return {
        description: cleaned || collapsed,
        isInstallment: true,
        installmentNumber,
        installmentCount,
      }
    }
  }

  return {
    description: collapsed,
    isInstallment: false,
  }
}

function isIgnoredLine(line: string): boolean {
  const normalized = normalizeText(line)
  if (!normalized) return true
  if (normalized === 'DATA COMERCIO VALOR') return true
  if (normalized.startsWith('* ESTE VALOR NAO FAZ PARTE DO TOTAL')) return true
  if (normalized.startsWith('COOP.:') || normalized.startsWith('NOME:')) return true
  if (normalized.startsWith('0800')) return true
  if (PAGE_FOOTER_RE.test(line)) return true
  return false
}

export function parseSicoobStatementText(
  rawText: string,
  options: { creditCardNextMonth: boolean; fallbackReferenceDate?: Date },
): ParsedSicoobStatement {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\t+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0)

  let referenceDate = options.fallbackReferenceDate ?? new Date()
  for (const line of lines.slice(0, 20)) {
    const dateMatch = line.match(HEADER_DATE_RE)
    if (dateMatch) {
      const day = Number(dateMatch[1])
      const month = Number(dateMatch[2])
      const year = Number(dateMatch[3])
      referenceDate = buildUtcDate(year, month, day)
      break
    }
  }

  let cardLastFourDigits: string | null = null
  for (const line of lines.slice(0, 25)) {
    const cardMatch = line.match(CARD_LAST_FOUR_RE)
    if (cardMatch) {
      cardLastFourDigits = cardMatch[1]
      break
    }
  }

  let section: StatementSection | null = null
  let declaredTotalCents: number | null = null
  const items: ParsedStatementItem[] = []
  const skipped: SkippedStatementItem[] = []

  let currentEntry: {
    section: StatementSection
    day: number
    month: number
    parts: string[]
  } | null = null

  let sequence = 0

  const finalizeEntry = (
    entry: { section: StatementSection; day: number; month: number; parts: string[] },
    amountRaw: string,
  ) => {
    const joinedDescription = entry.parts.join(' ').replace(/\s+/g, ' ').trim()
    const amountCents = parseBrazilianAmountToCents(amountRaw)
    const rawLine = `${String(entry.day).padStart(2, '0')}/${String(entry.month).padStart(2, '0')} ${joinedDescription} ${amountRaw}`

    if (amountCents <= 0 || joinedDescription.includes('*')) {
      skipped.push({
        rawLine,
        reason: amountCents < 0 ? 'Pagamento/crédito na fatura' : joinedDescription.includes('*') ? 'Não compõe o total da fatura' : 'Valor zerado',
        amount: Number((amountCents / 100).toFixed(2)),
      })
      return
    }

    const parsedDesc = parseDescriptionAndInstallment(joinedDescription)
    const purchaseDate = resolvePurchaseDate(entry.day, entry.month, referenceDate)
    const paymentDate = resolveStatementPaymentDate(
      purchaseDate,
      referenceDate,
      parsedDesc.isInstallment,
      options.creditCardNextMonth,
    )

    sequence += 1
    items.push({
      tempId: `${entry.section}-${sequence}`,
      section: entry.section,
      rawDescription: joinedDescription,
      description: parsedDesc.description,
      amountCents,
      amount: Number((amountCents / 100).toFixed(2)),
      date: purchaseDate,
      paymentDate,
      isInstallment: parsedDesc.isInstallment,
      ...(parsedDesc.isInstallment
        ? {
            installmentNumber: parsedDesc.installmentNumber,
            installmentCount: parsedDesc.installmentCount,
            totalInstallmentAmountCents: amountCents * (parsedDesc.installmentCount ?? 1),
          }
        : {}),
    })
  }

  for (const line of lines) {
    const normalized = normalizeText(line)

    if (normalized.includes('PARCELADOS COM VENCIMENTO FUTURO')) {
      currentEntry = null
      break
    }

    if (normalized.startsWith('AUTORIZACOES PENDENTES')) {
      currentEntry = null
      section = 'pending'
      continue
    }

    if (normalized.startsWith('MOVIMENTOS PARA A PROXIMA FATURA')) {
      currentEntry = null
      section = 'next_invoice'
      continue
    }

    if (normalized.startsWith('TOTAL:') || normalized === 'TOTAL') {
      currentEntry = null
      if (section === 'next_invoice') {
        const totalMatch = line.match(BRAZILIAN_AMOUNT_RE)
        if (totalMatch) {
          declaredTotalCents = parseBrazilianAmountToCents(totalMatch[0])
        }
        section = null
      }
      continue
    }

    if (!section || isIgnoredLine(line)) {
      continue
    }

    const startMatch = line.match(ENTRY_START_RE)
    if (startMatch) {
      const day = Number(startMatch[1])
      const month = Number(startMatch[2])
      const rest = (startMatch[3] ?? '').trim()

      // Guard against invalid dates accidentally matching DD/MM
      if (day < 1 || day > 31 || month < 1 || month > 12) {
        if (currentEntry) currentEntry.parts.push(line)
        continue
      }

      // Discard any previous incomplete entry (should not happen in valid Sicoob PDFs)
      currentEntry = { section, day, month, parts: [] }

      if (rest) {
        const trailingMatch = rest.match(TRAILING_AMOUNT_RE)
        if (trailingMatch && trailingMatch[1].trim().length > 0) {
          currentEntry.parts.push(trailingMatch[1].trim())
          finalizeEntry(currentEntry, trailingMatch[2])
          currentEntry = null
        } else {
          currentEntry.parts.push(rest)
        }
      }
      continue
    }

    if (currentEntry) {
      // Standalone amount on its own line
      if (/^-?\d{1,3}(?:\.\d{3})*,\d{2}$/.test(line)) {
        finalizeEntry(currentEntry, line)
        currentEntry = null
        continue
      }

      const trailingMatch = line.match(TRAILING_AMOUNT_RE)
      if (trailingMatch) {
        if (trailingMatch[1].trim().length > 0) {
          currentEntry.parts.push(trailingMatch[1].trim())
        }
        finalizeEntry(currentEntry, trailingMatch[2])
        currentEntry = null
      } else {
        currentEntry.parts.push(line)
      }
    }
  }

  const computedTotalCents = items
    .filter((item) => item.section === 'next_invoice')
    .reduce((sum, item) => sum + item.amountCents, 0)

  return {
    bank: 'sicoob',
    referenceDate,
    cardLastFourDigits,
    declaredTotalCents,
    computedTotalCents,
    items,
    skipped,
  }
}
