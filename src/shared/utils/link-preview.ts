const MAX_HTML_BYTES = 256_000
const FETCH_TIMEOUT_MS = 8_000

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host === '::1' || host === '[::1]') return true
  if (host.startsWith('127.')) return true
  if (host.startsWith('10.')) return true
  if (host.startsWith('192.168.')) return true
  if (host.startsWith('169.254.')) return true
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(host)) return true
  return false
}

export function normalizePublicHttpUrl(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  if (isPrivateHost(parsed.hostname)) return null
  if (parsed.username || parsed.password) return null

  return parsed.toString()
}

function extractMetaContent(html: string, attr: 'property' | 'name', key: string): string | null {
  const patterns = [
    new RegExp(
      `<meta[^>]+${attr}=["']${key}["'][^>]+content=["']([^"']+)["']`,
      'i',
    ),
    new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+${attr}=["']${key}["']`,
      'i',
    ),
  ]

  for (const pattern of patterns) {
    const match = html.match(pattern)
    if (match?.[1]) return match[1].trim()
  }

  return null
}

function resolveImageUrl(candidate: string | null, pageUrl: string): string | null {
  if (!candidate) return null
  try {
    return new URL(candidate, pageUrl).toString()
  } catch {
    return null
  }
}

export function extractPreviewImageFromHtml(html: string, pageUrl: string): string | null {
  const og =
    extractMetaContent(html, 'property', 'og:image') ||
    extractMetaContent(html, 'property', 'og:image:url') ||
    extractMetaContent(html, 'name', 'twitter:image') ||
    extractMetaContent(html, 'name', 'twitter:image:src')

  return resolveImageUrl(og, pageUrl)
}

export async function resolveLinkImageUrl(rawUrl: string): Promise<string | null> {
  const url = normalizePublicHttpUrl(rawUrl)
  if (!url) return null

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,image/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
      },
    })

    if (!response.ok) return null

    const contentType = response.headers.get('content-type') ?? ''
    if (contentType.startsWith('image/')) return url

    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
      return null
    }

    const html = (await response.text()).slice(0, MAX_HTML_BYTES)
    return extractPreviewImageFromHtml(html, response.url || url)
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}
