import { PDFParse } from 'pdf-parse'
import { addMonths } from '../../../shared/utils/date'
import { fromCents, toCents } from '../../../shared/utils/money'
import {
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from '../../../shared/errors/AppError'
import { IUsersRepository } from '../../auth/repositories/IUsersRepository'
import { ITransactionsRepository } from '../../transactions/repositories/ITransactionsRepository'
import { serializeTransaction } from '../../transactions/serializers/transaction.serializer'
import { ICreditCardsRepository } from '../repositories/ICreditCardsRepository'
import { ConfirmCreditCardImportInput } from '../schemas/credit-card-import.schemas'
import { parseSicoobStatementText } from '../utils/sicoob-statement.parser'
import { matchStatementItems } from '../utils/statement-matcher'

async function extractTextFromPdf(buffer: Buffer): Promise<string> {
  const parser = new PDFParse({ data: buffer })
  try {
    const result = await parser.getText()
    return result.text
  } catch (error) {
    throw new ValidationError(
      'Não foi possível ler o arquivo PDF. Envie um extrato válido do Sicoob em PDF.',
      { file: [error instanceof Error ? error.message : 'PDF inválido.'] },
    )
  } finally {
    await parser.destroy().catch(() => undefined)
  }
}

export class PreviewCreditCardImportUseCase {
  constructor(
    private creditCardsRepository: ICreditCardsRepository,
    private transactionsRepository: ITransactionsRepository,
    private usersRepository: IUsersRepository,
  ) {}

  async execute(userId: string, creditCardId: string, fileBuffer: Buffer) {
    const card = await this.creditCardsRepository.findById(creditCardId, userId)
    if (!card) throw new NotFoundError('Cartão não encontrado.')

    if (!card.allowImport) {
      throw new ValidationError(
        'Este cartão não está habilitado para importação de extrato. Ative a opção "Aceita importar" nas configurações do cartão.',
      )
    }

    const user = await this.usersRepository.findById(userId)
    if (!user) throw new UnauthorizedError('Usuário não encontrado.')

    const text = await extractTextFromPdf(fileBuffer)
    const parsed = parseSicoobStatementText(text, {
      creditCardNextMonth: user.creditCardNextMonth,
    })

    if (parsed.items.length === 0 && parsed.skipped.length === 0) {
      throw new ValidationError(
        'Nenhum lançamento foi encontrado neste PDF. Verifique se é um extrato "Lançamentos Futuros do Cartão de Crédito" do Sicoob.',
      )
    }

    const existingTransactions = await this.transactionsRepository.findAllByCreditCard(
      creditCardId,
      userId,
    )

    const matchesMap = matchStatementItems(parsed.items, existingTransactions)

    return {
      bank: parsed.bank,
      creditCard: {
        id: card.id,
        name: card.name,
        lastFourDigits: card.lastFourDigits,
      },
      creditCardNextMonth: user.creditCardNextMonth,
      referenceDate: parsed.referenceDate.toISOString(),
      cardLastFourDigits: parsed.cardLastFourDigits,
      cardDigitsMismatch: Boolean(
        parsed.cardLastFourDigits && parsed.cardLastFourDigits !== card.lastFourDigits,
      ),
      declaredTotal:
        parsed.declaredTotalCents !== null ? fromCents(parsed.declaredTotalCents) : null,
      computedTotal: fromCents(parsed.computedTotalCents),
      items: parsed.items.map((item) => ({
        tempId: item.tempId,
        section: item.section,
        description: item.description,
        rawDescription: item.rawDescription,
        amount: item.amount,
        date: item.date.toISOString(),
        paymentDate: item.paymentDate.toISOString(),
        isInstallment: item.isInstallment,
        installmentNumber: item.installmentNumber ?? null,
        installmentCount: item.installmentCount ?? null,
        totalInstallmentAmount:
          item.totalInstallmentAmountCents !== undefined
            ? fromCents(item.totalInstallmentAmountCents)
            : null,
        remainingInstallments:
          item.isInstallment && item.installmentCount && item.installmentNumber
            ? item.installmentCount - item.installmentNumber + 1
            : 1,
        matches: (matchesMap.get(item.tempId) ?? []).map((match) => ({
          ...match,
          date: match.date.toISOString(),
          paymentDate: match.paymentDate.toISOString(),
        })),
      })),
      skipped: parsed.skipped,
    }
  }
}

export class ConfirmCreditCardImportUseCase {
  constructor(
    private creditCardsRepository: ICreditCardsRepository,
    private transactionsRepository: ITransactionsRepository,
  ) {}

  async execute(
    userId: string,
    creditCardId: string,
    input: ConfirmCreditCardImportInput,
  ) {
    const card = await this.creditCardsRepository.findById(creditCardId, userId)
    if (!card) throw new NotFoundError('Cartão não encontrado.')

    if (!card.allowImport) {
      throw new ValidationError(
        'Este cartão não está habilitado para importação de extrato.',
      )
    }

    const uniqueCategoryIds = Array.from(new Set(input.items.map((item) => item.categoryId)))
    for (const categoryId of uniqueCategoryIds) {
      const ok = await this.transactionsRepository.categoryBelongsToUser(categoryId, userId)
      if (!ok) {
        throw new ValidationError('Categoria inválida para este usuário.', {
          categoryId: ['Categoria não encontrada.'],
        })
      }
    }

    const toCreate = []
    for (const item of input.items) {
      const amountCents = toCents(item.amount)

      if (item.isInstallment && item.installmentCount) {
        const startParcel = item.installmentNumber ?? 1
        const totalParcels = item.installmentCount

        for (let parcel = startParcel; parcel <= totalParcels; parcel += 1) {
          const monthsOffset = parcel - startParcel
          toCreate.push({
            userId,
            accountId: null,
            creditCardId,
            categoryId: item.categoryId,
            description: item.description,
            amount: amountCents,
            type: 'expense' as const,
            date: item.date,
            paymentDate: addMonths(item.paymentDate, monthsOffset),
            paymentMethod: 'credit' as const,
            notes: item.notes ?? 'Importado de extrato Sicoob',
            isInstallment: true,
            installmentCount: totalParcels,
            installmentNumber: parcel,
          })
        }
      } else {
        toCreate.push({
          userId,
          accountId: null,
          creditCardId,
          categoryId: item.categoryId,
          description: item.description,
          amount: amountCents,
          type: 'expense' as const,
          date: item.date,
          paymentDate: item.paymentDate,
          paymentMethod: 'credit' as const,
          notes: item.notes ?? 'Importado de extrato Sicoob',
          isInstallment: false,
          installmentCount: null,
          installmentNumber: null,
        })
      }
    }

    const created = await this.transactionsRepository.createMany(toCreate)

    return {
      importedItemsCount: input.items.length,
      createdTransactionsCount: created.length,
      transactions: created.map(serializeTransaction),
    }
  }
}
