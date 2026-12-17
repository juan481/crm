/**
 * Normaliza un dominio o host ("https://www.Gremio.AbbaSeguridad.com.ar:443/" → "gremio.abbaseguridad.com.ar").
 */
export function normalizeDomain(raw: string | null | undefined): string {
  if (!raw) return ''
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .split('?')[0]
    .replace(/:\d+$/, '')
    .replace(/^www\./, '')
    .replace(/\.+$/, '')
}

/**
 * ¿Este host corresponde al dominio principal de la plataforma (JustCRM),
 * localhost o un preview de Vercel?
 */
export function isPlatformHost(rawHost: string | null | undefined): boolean {
  const h = normalizeDomain(rawHost)
  if (!h) return true
  if (h === 'localhost' || h === '127.0.0.1' || h.endsWith('.localhost')) return true
  if (h.endsWith('.vercel.app')) return true
  if (h === 'justcreate.com.ar' || h.endsWith('.justcreate.com.ar')) return true

  const envHost = normalizeDomain(process.env.NEXT_PUBLIC_APP_URL)
  if (envHost && h === envHost) return true

  return false
}

/**
 * true cuando el request entra por un dominio personalizado de un cliente
 * (ej. `abbaseguridad.com.ar` o `gremio.abbaseguridad.com.ar`).
 */
export function isCustomTenantHost(rawHost: string | null | undefined): boolean {
  const h = normalizeDomain(rawHost)
  return Boolean(h) && !isPlatformHost(h)
}

/**
 * Base URL de la app para armar links absolutos (mails, redirects, webhooks).
 *
 * - Si el request viene desde un dominio propio de una organización
 *   (`isCustomTenantHost`), respeta ese host para que cookies, magic links y
 *   redirecciones se mantengan en su propio dominio.
 * - En el dominio principal / previews / crons sin request, prioriza
 *   `NEXT_PUBLIC_APP_URL` y cae al host del request si la env var falta o es
 *   un placeholder.
 */
export function appBaseUrl(req?: { headers: Headers }): string {
  if (req) {
    const reqHost = req.headers.get('x-forwarded-host') ?? req.headers.get('host')
    const proto = req.headers.get('x-forwarded-proto') ?? 'https'
    if (reqHost && isCustomTenantHost(reqHost)) {
      return `${proto}://${reqHost.split(',')[0].trim()}`
    }
  }

  const env = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/$/, '')
  const envUsable = env && !/placeholder|localhost|example\.com|127\.0\.0\.1/i.test(env)
  if (envUsable) return env

  if (req) {
    const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host')
    const proto = req.headers.get('x-forwarded-proto') ?? 'https'
    if (host) return `${proto}://${host.split(',')[0].trim()}`
  }
  return env
}
