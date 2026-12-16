import { createPublicKey, verify as verifySig } from 'node:crypto'
import { prisma } from '@/lib/db'
import { mcpIssuer } from './config'
import { igualSeguro, nuevoToken, sha256 } from './crypto'
import { fetchJsonSeguro } from './net'

// Clientes OAuth = asistentes (Claude, ChatGPT, Gemini…). Dos formas de
// conocerlos, ambas de la spec MCP:
//  - CIMD (preferida desde 2026-07-28): el client_id ES una URL https con su
//    documento de metadata. Lo bajamos nosotros (net.ts, anti-SSRF) y
//    validamos que el client_id coincida y que el redirect_uri esté listado.
//  - DCR (RFC 7591, compatibilidad): el asistente se registra solo en
//    /api/oauth/register y le damos un client_id aleatorio.

export class OAuthError extends Error {
  constructor(readonly error: string, readonly description: string, readonly status = 400) { super(description) }
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])
const AUTH_METHODS = ['none', 'client_secret_post', 'client_secret_basic'] as const
const CIMD_TTL_MS = 24 * 3600_000

/** Redirect aceptable: https (sin fragmento) o http sólo a loopback (apps de escritorio/CLI). */
export function redirectValido(uri: unknown): uri is string {
  if (typeof uri !== 'string' || uri.length > 500) return false
  let u: URL
  try { u = new URL(uri) } catch { return false }
  if (u.hash || u.username || u.password) return false
  if (u.protocol === 'https:') return true
  return u.protocol === 'http:' && LOOPBACK.has(u.hostname)
}

/** Comparación exacta; en loopback se ignora el puerto (RFC 8252 §7.3). */
export function redirectCoincide(registrados: string[], pedido: string): boolean {
  if (registrados.includes(pedido)) return true
  let p: URL
  try { p = new URL(pedido) } catch { return false }
  if (p.protocol !== 'http:' || !LOOPBACK.has(p.hostname)) return false
  return registrados.some((r) => {
    try {
      const u = new URL(r)
      return u.protocol === 'http:' && u.hostname === p.hostname && u.pathname === p.pathname && u.search === p.search
    } catch { return false }
  })
}

const limpiarNombre = (s: unknown, fallback: string) =>
  (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 80) : '') || fallback

/** "Claude (claude.ai)": nombre declarado + dominio que RECIBE el código (no falsificable). */
export function etiquetaAsistente(nombre: string, redirectUri: string): string {
  let host = ''
  try { host = new URL(redirectUri).hostname } catch { /* */ }
  return host ? `${nombre} (${host})` : nombre
}

// ─── DCR ─────────────────────────────────────────────────────────────────
export async function registrarDcr(body: any, ip: string) {
  if (!body || typeof body !== 'object') throw new OAuthError('invalid_client_metadata', 'Body inválido')
  const uris = body.redirect_uris
  if (!Array.isArray(uris) || uris.length < 1 || uris.length > 5 || !uris.every(redirectValido)) {
    throw new OAuthError('invalid_redirect_uri', 'redirect_uris: 1 a 5 URLs https (o http a localhost)')
  }
  const grants = body.grant_types ?? ['authorization_code']
  if (!Array.isArray(grants) || grants.some((g: unknown) => g !== 'authorization_code' && g !== 'refresh_token')) {
    throw new OAuthError('invalid_client_metadata', 'grant_types soportados: authorization_code, refresh_token')
  }
  const responseTypes = body.response_types ?? ['code']
  if (!Array.isArray(responseTypes) || responseTypes.some((r: unknown) => r !== 'code')) {
    throw new OAuthError('invalid_client_metadata', 'response_types soportado: code')
  }
  const authMethod = body.token_endpoint_auth_method ?? 'none'
  if (!(AUTH_METHODS as readonly string[]).includes(authMethod)) {
    throw new OAuthError('invalid_client_metadata', `token_endpoint_auth_method soportados: ${AUTH_METHODS.join(', ')}`)
  }

  const clientId = `jcc_${nuevoToken('codigo').slice(5, 37)}`
  const secreto = authMethod === 'none' ? null : nuevoToken('secreto')
  const nombre = limpiarNombre(body.client_name, 'Asistente')
  await prisma.mcpCliente.create({
    data: {
      clientId, tipo: 'DCR', nombre, redirectUris: uris, authMethod,
      secretHash: secreto ? sha256(secreto) : null,
      clientUri: typeof body.client_uri === 'string' && redirectValido(body.client_uri) ? body.client_uri : null,
      registroIp: ip,
    },
  })
  return {
    client_id: clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    ...(secreto && { client_secret: secreto, client_secret_expires_at: 0 }),
    client_name: nombre,
    redirect_uris: uris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: authMethod,
  }
}

/** Limpieza oportunista: registros DCR de más de 24 h que nunca se usaron. */
export async function podarDcrHuerfanos() {
  await prisma.mcpCliente.deleteMany({
    where: { tipo: 'DCR', createdAt: { lt: new Date(Date.now() - 24 * 3600_000) }, conexiones: { none: {} } },
  }).catch(() => {})
}

// ─── CIMD ────────────────────────────────────────────────────────────────
const esCimd = (clientId: string) => clientId.startsWith('https://')

async function bajarCimd(clientId: string) {
  let u: URL
  try { u = new URL(clientId) } catch { throw new OAuthError('invalid_client', 'client_id inválido') }
  if (u.pathname === '/' || u.hash) throw new OAuthError('invalid_client', 'El client_id CIMD tiene que ser una URL https con path')
  const doc: any = await fetchJsonSeguro(clientId).catch((e) => {
    throw new OAuthError('invalid_client', `No se pudo validar el asistente: ${e.message}`)
  })
  if (!doc || doc.client_id !== clientId) throw new OAuthError('invalid_client', 'El documento del asistente no coincide con su client_id')
  const uris = doc.redirect_uris
  if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(redirectValido)) {
    throw new OAuthError('invalid_client', 'El documento del asistente no tiene redirect_uris válidos')
  }
  const authMethod = doc.token_endpoint_auth_method ?? 'none'
  if (authMethod !== 'none' && authMethod !== 'private_key_jwt') {
    throw new OAuthError('invalid_client', 'Método de autenticación del asistente no soportado')
  }
  const jwksUri = typeof doc.jwks_uri === 'string' && redirectValido(doc.jwks_uri) && doc.jwks_uri.startsWith('https://') ? doc.jwks_uri : null
  const jwks = doc.jwks && Array.isArray(doc.jwks.keys) ? doc.jwks : null
  if (authMethod === 'private_key_jwt' && !jwksUri && !jwks) throw new OAuthError('invalid_client', 'private_key_jwt sin claves publicadas')
  return { nombre: limpiarNombre(doc.client_name, u.hostname), uris: uris as string[], authMethod, jwksUri, jwks }
}

export async function resolverCliente(clientId: unknown) {
  if (typeof clientId !== 'string' || !clientId || clientId.length > 500) throw new OAuthError('invalid_client', 'Falta client_id')
  const existente = await prisma.mcpCliente.findUnique({ where: { clientId } })
  if (!esCimd(clientId)) {
    if (!existente || existente.tipo !== 'DCR') throw new OAuthError('invalid_client', 'Asistente no registrado', 401)
    return existente
  }
  if (existente && existente.metadataVenceAt && existente.metadataVenceAt.getTime() > Date.now()) return existente
  const d = await bajarCimd(clientId)
  const data = {
    nombre: d.nombre, redirectUris: d.uris, authMethod: d.authMethod, jwksUri: d.jwksUri, jwks: d.jwks ?? undefined,
    metadataVenceAt: new Date(Date.now() + CIMD_TTL_MS), clientUri: new URL(clientId).origin,
  }
  return prisma.mcpCliente.upsert({ where: { clientId }, create: { clientId, tipo: 'CIMD', ...data }, update: data })
}

// ─── Autenticación del cliente en /token y /revoke ───────────────────────
type Cliente = Awaited<ReturnType<typeof resolverCliente>>

function b64urlJson(s: string) { return JSON.parse(Buffer.from(s, 'base64url').toString('utf8')) }

async function verificarAssertion(cliente: Cliente, assertion: string, tokenEndpoint: string) {
  const partes = assertion.split('.')
  if (partes.length !== 3 || assertion.length > 8000) throw new OAuthError('invalid_client', 'client_assertion inválido', 401)
  let header: any, claims: any
  try { header = b64urlJson(partes[0]); claims = b64urlJson(partes[1]) } catch {
    throw new OAuthError('invalid_client', 'client_assertion inválido', 401)
  }
  if (!header || !claims || typeof claims !== 'object') throw new OAuthError('invalid_client', 'client_assertion inválido', 401)
  const algs: Record<string, { hash: string; ec?: boolean; pss?: boolean }> = {
    RS256: { hash: 'sha256' }, PS256: { hash: 'sha256', pss: true }, ES256: { hash: 'sha256', ec: true },
  }
  const alg = algs[header?.alg]
  if (!alg) throw new OAuthError('invalid_client', 'Algoritmo no soportado', 401)

  const set: any = cliente.jwks ?? (cliente.jwksUri ? await fetchJsonSeguro(cliente.jwksUri, { maxBytes: 64 * 1024 }) : null)
  const claves: any[] = Array.isArray(set?.keys) ? set.keys : []
  const candidatas = claves.filter((k) => !header.kid || k.kid === header.kid)
  const ahora = Math.floor(Date.now() / 1000)
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (claims.iss !== cliente.clientId || claims.sub !== cliente.clientId) throw new OAuthError('invalid_client', 'iss/sub no coinciden', 401)
  if (!aud.includes(tokenEndpoint) && !aud.includes(mcpIssuer())) throw new OAuthError('invalid_client', 'aud inválido', 401)
  if (typeof claims.exp !== 'number' || claims.exp < ahora || claims.exp > ahora + 600) throw new OAuthError('invalid_client', 'exp inválido', 401)

  const datos = Buffer.from(`${partes[0]}.${partes[1]}`)
  const firma = Buffer.from(partes[2], 'base64url')
  const ok = candidatas.some((jwk) => {
    try {
      const key = createPublicKey({ key: jwk, format: 'jwk' })
      return verifySig(alg.hash, datos, {
        key, ...(alg.ec && { dsaEncoding: 'ieee-p1363' as const }), ...(alg.pss && { padding: 6, saltLength: 32 }),
      }, firma)
    } catch { return false }
  })
  if (!ok) throw new OAuthError('invalid_client', 'Firma del cliente inválida', 401)
}

/** Identifica y autentica al cliente según cómo se registró. Devuelve el McpCliente. */
export async function autenticarCliente(headers: Headers, p: URLSearchParams, tokenEndpoint: string): Promise<Cliente> {
  let clientId = p.get('client_id')
  let secreto = p.get('client_secret')
  const basic = /^Basic\s+(.+)$/i.exec(headers.get('authorization') ?? '')
  if (basic) {
    const [id, sec] = Buffer.from(basic[1], 'base64').toString('utf8').split(':')
    clientId = decodeURIComponent(id ?? '')
    secreto = decodeURIComponent(sec ?? '')
  }
  const cliente = await resolverCliente(clientId)
  const assertion = p.get('client_assertion')

  if (cliente.authMethod === 'private_key_jwt') {
    if (p.get('client_assertion_type') !== 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer' || !assertion) {
      throw new OAuthError('invalid_client', 'Falta client_assertion', 401)
    }
    await verificarAssertion(cliente, assertion, tokenEndpoint)
  } else if (cliente.authMethod === 'client_secret_post' || cliente.authMethod === 'client_secret_basic') {
    if (!secreto || !cliente.secretHash || !igualSeguro(sha256(secreto), cliente.secretHash)) {
      throw new OAuthError('invalid_client', 'Credenciales del cliente inválidas', 401)
    }
  }
  return cliente
}
