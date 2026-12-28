import { Router } from 'express'
import multer from 'multer'
import { ValidationError } from '../../../shared/errors/AppError'
import { asyncHandler } from '../../../infra/http/middlewares/async-handler'
import { ensureAuthenticated } from '../../../infra/http/middlewares/auth'
import { validate } from '../../../infra/http/middlewares/validate'
import { CreditCardsController } from '../../../modules/credit-cards/controllers/CreditCardsController'
import { confirmCreditCardImportSchema } from '../../../modules/credit-cards/schemas/credit-card-import.schemas'
import {
  createCreditCardSchema,
  updateCreditCardSchema,
} from '../../../modules/credit-cards/schemas/credit-card.schemas'

const controller = new CreditCardsController()
export const creditCardsRoutes = Router()

const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const isPdf =
      file.mimetype === 'application/pdf' ||
      file.originalname.toLowerCase().endsWith('.pdf')
    if (!isPdf) {
      cb(new ValidationError('Apenas arquivos PDF são permitidos.', { file: ['Envie um arquivo .pdf.'] }))
      return
    }
    cb(null, true)
  },
})

creditCardsRoutes.use(ensureAuthenticated)

creditCardsRoutes.get('/', asyncHandler((req, res) => controller.list(req, res)))
creditCardsRoutes.post(
  '/',
  validate(createCreditCardSchema),
  asyncHandler((req, res) => controller.create(req, res)),
)
creditCardsRoutes.get('/:id', asyncHandler((req, res) => controller.show(req, res)))
creditCardsRoutes.patch(
  '/:id',
  validate(updateCreditCardSchema),
  asyncHandler((req, res) => controller.update(req, res)),
)
creditCardsRoutes.delete('/:id', asyncHandler((req, res) => controller.delete(req, res)))
creditCardsRoutes.post(
  '/:id/import/preview',
  pdfUpload.single('file'),
  asyncHandler((req, res) => controller.previewImport(req, res)),
)
creditCardsRoutes.post(
  '/:id/import/confirm',
  validate(confirmCreditCardImportSchema),
  asyncHandler((req, res) => controller.confirmImport(req, res)),
)
