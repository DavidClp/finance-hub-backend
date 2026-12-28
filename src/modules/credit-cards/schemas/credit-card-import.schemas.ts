import { z } from 'zod'

export const confirmCreditCardImportItemSchema = z
  .object({
    description: z.string().trim().min(1).max(160),
    amount: z.number().positive(),
    date: z.coerce.date(),
    paymentDate: z.coerce.date(),
    categoryId: z.string().uuid(),
    notes: z.string().trim().max(1000).optional(),
    isInstallment: z.boolean().default(false),
    installmentNumber: z.number().int().min(1).max(60).optional(),
    installmentCount: z.number().int().min(2).max(60).optional(),
  })
  .superRefine((item, ctx) => {
    if (item.isInstallment) {
      if (!item.installmentCount) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'installmentCount é obrigatório para item parcelado.',
          path: ['installmentCount'],
        })
      }
      const current = item.installmentNumber ?? 1
      if (item.installmentCount && current > item.installmentCount) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'installmentNumber não pode ser maior que installmentCount.',
          path: ['installmentNumber'],
        })
      }
    }
  })

export const confirmCreditCardImportSchema = z.object({
  items: z.array(confirmCreditCardImportItemSchema).min(1, 'Selecione ao menos um item para importar.'),
})

export type ConfirmCreditCardImportInput = z.infer<typeof confirmCreditCardImportSchema>
