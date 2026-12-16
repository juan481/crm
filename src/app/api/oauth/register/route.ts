import { NextRequest, NextResponse } from 'next/server'
import { checkRateLimit } from '@/lib/rate-limit'
import { LIMITES, mcpDeshabilitado } from '@/lib/mcp/config'
import { ipDe, leerBodyLimitado, permitir } from '@/lib/mcp/guard'
import { CORS_PUBLICO, demasiadas, errorOAuth, jsonOAuth } from '@/lib/mcp/http'
import { OAuthError, podarDcrHuerfanos, registrarDcr } from '@/lib/mcp/oauth-clients'

// RFC 7591 — registro dinámico de asistentes (compatibilidad; la spec MCP
// 2026-07-28 prefiere CIMD). Público por definición, así que va con doble
// límite por IP (memoria + base) y los registros sin uso se limpian a las 24 h.
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  if (mcpDeshabilitado()) return jsonOAuth({ error: 'temporarily_unavailable' }, 503)
  const ip = ipDe(req)
  if (!permitir(`oauth:${ip}`, LIMITES.ipPorMinutoOauth)) return demasiadas()
  try {
    const { limited } = await checkRateLimit('mcp_dcr', ip, { max: LIMITES.registrosPorHoraIp, windowMinutes: 60 })
    if (limited) return demasiadas(3600)
    const raw = await leerBodyLimitado(req, LIMITES.bodyMaxOauth)
    if (raw === null) throw new OAuthError('invalid_client_metadata', 'Body demasiado grande', 413)
    let body: unknown
    try { body = JSON.parse(raw) } catch { throw new OAuthError('invalid_client_metadata', 'JSON inválido') }
    const r = await registrarDcr(body, ip)
    podarDcrHuerfanos()
    return jsonOAuth(r, 201, CORS_PUBLICO)
  } catch (e) {
    return errorOAuth(e)
  }
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_PUBLICO })
}
