import { Request, Response } from 'express'
import { ValidationError } from '../../../shared/errors/AppError'
import { PrismaUsersRepository } from '../../auth/repositories/PrismaUsersRepository'
import { PrismaTransactionsRepository } from '../../transactions/repositories/PrismaTransactionsRepository'
import { PrismaCreditCardsRepository } from '../repositories/PrismaCreditCardsRepository'
import {
  ConfirmCreditCardImportUseCase,
  PreviewCreditCardImportUseCase,
} from '../use-cases/credit-card-import.use-cases'
import {
  CreateCreditCardUseCase,
  DeleteCreditCardUseCase,
  GetCreditCardUseCase,
  ListCreditCardsUseCase,
  UpdateCreditCardUseCase,
} from '../use-cases/credit-card.use-cases'

const creditCardsRepository = new PrismaCreditCardsRepository()
const transactionsRepository = new PrismaTransactionsRepository()
const usersRepository = new PrismaUsersRepository()

export class CreditCardsController {
  async create(request: Request, response: Response) {
    const useCase = new CreateCreditCardUseCase(creditCardsRepository)
    const data = await useCase.execute(request.user!.id, request.body)
    return response.status(201).json({ data })
  }

  async list(request: Request, response: Response) {
    const useCase = new ListCreditCardsUseCase(creditCardsRepository)
    const data = await useCase.execute(request.user!.id)
    return response.status(200).json({ data })
  }

  async show(request: Request, response: Response) {
    const useCase = new GetCreditCardUseCase(creditCardsRepository)
    const data = await useCase.execute(request.user!.id, request.params.id)
    return response.status(200).json({ data })
  }

  async update(request: Request, response: Response) {
    const useCase = new UpdateCreditCardUseCase(creditCardsRepository)
    const data = await useCase.execute(request.user!.id, request.params.id, request.body)
    return response.status(200).json({ data })
  }

  async delete(request: Request, response: Response) {
    const useCase = new DeleteCreditCardUseCase(creditCardsRepository)
    await useCase.execute(request.user!.id, request.params.id)
    return response.status(204).send()
  }

  async previewImport(request: Request, response: Response) {
    if (!request.file) {
      throw new ValidationError('Envie um arquivo PDF no campo "file".', {
        file: ['Arquivo obrigatório.'],
      })
    }

    const useCase = new PreviewCreditCardImportUseCase(
      creditCardsRepository,
      transactionsRepository,
      usersRepository,
    )
    const data = await useCase.execute(
      request.user!.id,
      request.params.id,
      request.file.buffer,
    )
    return response.status(200).json({ data })
  }

  async confirmImport(request: Request, response: Response) {
    const useCase = new ConfirmCreditCardImportUseCase(
      creditCardsRepository,
      transactionsRepository,
    )
    const data = await useCase.execute(request.user!.id, request.params.id, request.body)
    return response.status(201).json({ data })
  }
}
