import { NextRequest, NextResponse } from 'next/server'
import { LIMITES, MCP_SCOPE, mcpDeshabilitado, mcpResource, mcpSecret, origenPermitido } from '@/lib/mcp/config'
import { formatoValido, sha256 } from '@/lib/mcp/crypto'
import { bloquear, bloqueadoHasta, ipDe, leerBodyLimitado, permitir } from '@/lib/mcp/guard'
import { desafio, SIN_CACHE } from '@/lib/mcp/http'
import { autenticar } from '@/lib/mcp/session'
import { mcpStore } from '@/lib/mcp/context'
import { mcpHandler } from '@/lib/mcp/server'

// Servidor MCP de JustCRM — conector para Claude, ChatGPT, Gemini y otros.
// Ver docs/MCP-ASISTENTES.md. Barreras en orden de costo, para que una
// ráfaga de pedidos (un asistente en loop, un script) se corte antes de
// llegar a la base:
//   1. apagado de emergencia (MCP_DISABLED=1)
//   2. límite por IP en memoria                      ─┐
//   3. Origin (DNS rebinding)                         │ sin tocar la base
//   4. forma del token / token frenado en memoria    ─┘
//   5. tamaño del body, sin lotes ni streams largos
//   6. token + límite por conexión en UNA consulta atómica
//   7. herramientas: permisos de la app, confirmación, tope de escrituras

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

// Métodos que sirve este endpoint. subscriptions/listen (streams largos) no:
// en serverless un stream abierto ocupa una función entera.
const METODOS = new Set(['initialize', 'ping', 'server/discover', 'tools/list', 'tools/call'])

function rpcError(id: unknown, code: number, message: string, status: number) {
  return NextResponse.json({ jsonrpc: '2.0', id: id ?? null, error: { code, message } }, { status, headers: SIN_CACHE })
}

function corsMcp(origin: string | null): Record<string, string> {
  if (!origin || !origenPermitido(origin)) return {}
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Method, Mcp-Name, Last-Event-ID',
    'Access-Control-Expose-Headers': 'WWW-Authenticate, Retry-After',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

function conCors(res: Response, origin: string | null): Response {
  for (const [k, v] of Object.entries(corsMcp(origin))) res.headers.set(k, v)
  return res
}

export async function POST(req: NextRequest) {
  const origin = req.headers.get('origin')
  if (mcpDeshabilitado()) return conCors(rpcError(null, -32000, 'El conector de JustCRM está pausado temporalmente.', 503), origin)
  if (!mcpSecret()) {
    console.error('[MCP] Falta MCP_SECRET (mínimo 32 caracteres): el conector queda apagado.')
    return conCors(rpcError(null, -32000, 'Conector no configurado.', 503), origin)
  }

  const ip = ipDe(req)
  if (!permitir(`mcp:${ip}`, LIMITES.ipPorMinutoMcp)) {
    return conCors(new NextResponse(JSON.stringify({ error: 'too_many_requests' }), { status: 429, headers: { 'Retry-After': '60', ...SIN_CACHE } }), origin)
  }
  if (!origenPermitido(origin)) return rpcError(null, -32000, 'Origin no permitido', 403)

  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '')
  const token = m?.[1]
  if (!token) return conCors(desafio(401), origin)
  if (!formatoValido('access', token)) return conCors(desafio(401, 'invalid_token', 'Token inválido'), origin)
  const claveToken = `tok:${sha256(token)}`
  const frenado = bloqueadoHasta(claveToken)
  if (frenado) {
    return conCors(new NextResponse(JSON.stringify({ error: 'too_many_requests' }), {
      status: 429, headers: { 'Retry-After': String(Math.ceil((frenado - Date.now()) / 1000)), ...SIN_CACHE },
    }), origin)
  }

  const raw = await leerBodyLimitado(req, LIMITES.bodyMaxMcp)
  if (raw === null) return conCors(rpcError(null, -32600, 'Solicitud demasiado grande', 413), origin)
  let body: any
  try { body = JSON.parse(raw) } catch { return conCors(rpcError(null, -32700, 'JSON inválido', 400), origin) }
  // Un lote ([...]) metería N llamadas en un solo pedido y esquivaría los límites.
  if (Array.isArray(body)) return conCors(rpcError(null, -32600, 'No se aceptan lotes: un mensaje por solicitud', 400), origin)
  if (!body || typeof body !== 'object' || body.jsonrpc !== '2.0') return conCors(rpcError(null, -32600, 'Mensaje JSON-RPC inválido', 400), origin)
  const metodo = typeof body.method === 'string' ? body.method : ''
  const esNotificacion = body.id === undefined
  if (!esNotificacion && !METODOS.has(metodo)) return conCors(rpcError(body.id, -32601, `Método no soportado: ${metodo || '(vacío)'}`, 404), origin)

  const auth = await autenticar(token, ip)
  if (!auth.ok) {
    if (auth.status === 401) return conCors(desafio(401, 'invalid_token', 'Token vencido o revocado'), origin)
    if (auth.status === 429) {
      bloquear(claveToken, Date.now() + (auth.retryAfterSeg ?? 60) * 1000)
      return conCors(new NextResponse(JSON.stringify({ error: 'too_many_requests', error_description: auth.error }), {
        status: 429, headers: { 'Retry-After': String(auth.retryAfterSeg ?? 60), ...SIN_CACHE },
      }), origin)
    }
    return conCors(desafio(403, 'insufficient_scope', auth.error), origin)
  }

  const sdkReq = new Request(req.url, { method: 'POST', headers: req.headers, body: raw })
  const res = await mcpStore.run(auth.ctx, () => mcpHandler().fetch(sdkReq, {
    parsedBody: body,
    authInfo: {
      token: auth.ctx.conexionId, // nunca el token real: el SDK no lo necesita
      clientId: auth.ctx.clienteId,
      scopes: [MCP_SCOPE],
      resource: new URL(mcpResource()),
      extra: { userId: auth.ctx.user.id },
    },
  }))
  res.headers.set('Cache-Control', 'no-store')
  return conCors(res, origin)
}

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsMcp(req.headers.get('origin')) })
}

const noPermitido = () => new NextResponse(null, { status: 405, headers: { Allow: 'POST, OPTIONS' } })
export const GET = noPermitido
export const DELETE = noPermitido
export const PUT = noPermitido
export const PATCH = noPermitido
