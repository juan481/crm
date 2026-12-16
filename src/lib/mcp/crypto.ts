import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

// Tokens opacos con prefijo (se reconocen a simple vista en logs y en un
// escaneo de secretos) + 32 bytes aleatorios. En la base sólo va el SHA-256.
export const PREFIJO = {
  access: 'jcat_',
  refresh: 'jcrt_',
  codigo: 'jcac_',
  secreto: 'jccs_',
} as const

const B64URL_32 = '[A-Za-z0-9_-]{43}'
const FORMATO: Record<keyof typeof PREFIJO, RegExp> = {
  access: new RegExp(`^${PREFIJO.access}${B64URL_32}$`),
  refresh: new RegExp(`^${PREFIJO.refresh}${B64URL_32}$`),
  codigo: new RegExp(`^${PREFIJO.codigo}${B64URL_32}$`),
  secreto: new RegExp(`^${PREFIJO.secreto}${B64URL_32}$`),
}

export function nuevoToken(tipo: keyof typeof PREFIJO): string {
  return PREFIJO[tipo] + randomBytes(32).toString('base64url')
}

/** Chequeo de forma ANTES de ir a la base: basura → 401 sin consultas. */
export function formatoValido(tipo: keyof typeof PREFIJO, valor: string | null | undefined): valor is string {
  return typeof valor === 'string' && FORMATO[tipo].test(valor)
}

export function sha256(valor: string): string {
  return createHash('sha256').update(valor).digest('hex')
}

export function hmac(secreto: string, valor: string): string {
  return createHmac('sha256', secreto).update(valor).digest('base64url')
}

export function igualSeguro(a: string, b: string): boolean {
  const ba = Buffer.from(a)
  const bb = Buffer.from(b)
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

// PKCE (RFC 7636), sólo S256.
const VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/

export const challengeValido = (c: unknown): c is string => typeof c === 'string' && CHALLENGE_RE.test(c)

export function pkceOk(verifier: unknown, challenge: string): boolean {
  if (typeof verifier !== 'string' || !VERIFIER_RE.test(verifier)) return false
  const calculado = createHash('sha256').update(verifier).digest('base64url')
  return igualSeguro(calculado, challenge)
}

/** JSON con claves ordenadas: misma entrada → mismo texto, para firmar. */
export function jsonCanonico(valor: unknown): string {
  if (valor === null || typeof valor !== 'object') return JSON.stringify(valor ?? null)
  if (Array.isArray(valor)) return `[${valor.map(jsonCanonico).join(',')}]`
  const obj = valor as Record<string, unknown>
  return `{${Object.keys(obj).filter((k) => obj[k] !== undefined).sort()
    .map((k) => `${JSON.stringify(k)}:${jsonCanonico(obj[k])}`).join(',')}}`
}
