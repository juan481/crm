import { NextResponse } from 'next/server'
import { LIMITES, MCP_SCOPE, mcpBaseUrl } from './config'
import { leerBodyLimitado } from './guard'
import { OAuthError } from './oauth-clients'

export const SIN_CACHE = { 'Cache-Control': 'no-store', Pragma: 'no-cache' }

export const urlMetadataRecurso = () => `${mcpBaseUrl()}/.well-known/oauth-protected-resource/api/mcp`

/** 401/403 con el desafío que piden la spec MCP y RFC 6750/9728. */
export function desafio(status: 401 | 403, error?: 'invalid_token' | 'insufficient_scope', descripcion?: string) {
  const partes = [`resource_metadata="${urlMetadataRecurso()}"`, `scope="${MCP_SCOPE}"`]
  if (error) partes.unshift(`error="${error}"`)
  if (descripcion) partes.push(`error_description="${descripcion.replace(/"/g, "'")}"`)
  return new NextResponse(JSON.stringify({ error: error ?? 'unauthorized', ...(descripcion && { error_description: descripcion }) }), {
    status,
    headers: { 'content-type': 'application/json', 'WWW-Authenticate': `Bearer ${partes.join(', ')}`, ...SIN_CACHE },
  })
}

export function jsonOAuth(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...SIN_CACHE, ...extra } })
}

export function errorOAuth(e: unknown) {
  if (e instanceof OAuthError) {
    const extra: Record<string, string> = e.status === 401 ? { 'WWW-Authenticate': 'Basic realm="justcrm"' } : {}
    return jsonOAuth({ error: e.error, error_description: e.description }, e.status, extra)
  }
  console.error('[OAUTH]', e)
  return jsonOAuth({ error: 'server_error', error_description: 'Error interno' }, 500)
}

export function demasiadas(seg = 60) {
  return jsonOAuth({ error: 'too_many_requests', error_description: 'Demasiadas solicitudes, esperá un momento.' }, 429, { 'Retry-After': String(seg) })
}

/** Parámetros de un POST OAuth (form-urlencoded, o JSON en /register) con tope de tamaño. */
export async function leerParams(req: Request): Promise<URLSearchParams> {
  const raw = await leerBodyLimitado(req, LIMITES.bodyMaxOauth)
  if (raw === null) throw new OAuthError('invalid_request', 'Body demasiado grande', 413)
  const tipo = req.headers.get('content-type') ?? ''
  if (/application\/json/i.test(tipo)) {
    let obj: unknown
    try { obj = JSON.parse(raw || '{}') } catch { throw new OAuthError('invalid_request', 'JSON inválido') }
    const p = new URLSearchParams()
    for (const [k, v] of Object.entries((obj ?? {}) as Record<string, unknown>)) if (typeof v === 'string') p.set(k, v)
    return p
  }
  return new URLSearchParams(raw)
}

/** CORS para endpoints públicos que también consumen clientes web (metadata, token, register). */
export const CORS_PUBLICO = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, MCP-Protocol-Version',
  'Access-Control-Max-Age': '86400',
}
