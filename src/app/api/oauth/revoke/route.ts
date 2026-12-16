import { NextRequest, NextResponse } from 'next/server'
import { LIMITES, mcpBaseUrl } from '@/lib/mcp/config'
import { ipDe, permitir } from '@/lib/mcp/guard'
import { CORS_PUBLICO, demasiadas, errorOAuth, leerParams } from '@/lib/mcp/http'
import { autenticarCliente } from '@/lib/mcp/oauth-clients'
import { revocarPorToken } from '@/lib/mcp/tokens'

// RFC 7009 — el asistente puede desconectarse solo. Siempre 200 (no revela
// si el token existía).
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  if (!permitir(`oauth:${ipDe(req)}`, LIMITES.ipPorMinutoOauth)) return demasiadas()
  try {
    const p = await leerParams(req)
    const cliente = await autenticarCliente(req.headers, p, `${mcpBaseUrl()}/api/oauth/token`)
    await revocarPorToken(p.get('token'), cliente.id)
    return new NextResponse(null, { status: 200, headers: CORS_PUBLICO })
  } catch (e) {
    return errorOAuth(e)
  }
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_PUBLICO })
}
