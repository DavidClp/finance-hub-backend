import { ValidationError } from '../../../shared/errors/AppError'
import { normalizePublicHttpUrl, resolveLinkImageUrl } from '../../../shared/utils/link-preview'

export async function resolvePlanningItemLinkFields(rawLink?: string | null) {
  if (rawLink === undefined) return {}

  if (rawLink === null || !String(rawLink).trim()) {
    return { link: null, imageUrl: null }
  }

  const normalized = normalizePublicHttpUrl(rawLink)
  if (!normalized) {
    throw new ValidationError('Informe um link válido (http ou https).')
  }

  const imageUrl = await resolveLinkImageUrl(normalized)
  return { link: normalized, imageUrl }
}
