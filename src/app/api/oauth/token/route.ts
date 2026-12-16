import { NextRequest, NextResponse } from 'next/server'
import { LIMITES, mcpBaseUrl, mcpDeshabilitado } from '@/lib/mcp/config'
import { ipDe, permitir } from '@/lib/mcp/guard'
import { CORS_PUBLICO, demasiadas, errorOAuth, jsonOAuth, leerParams } from '@/lib/mcp/http'
import { autenticarCliente, etiquetaAsistente, OAuthError } from '@/lib/mcp/oauth-clients'
import { canjearCodigo, rotar } from '@/lib/mcp/tokens'

// Token endpoint OAuth 2.1: authorization_code (+PKCE S256) y refresh_token
// (rotativo, con detección de reuso).
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  if (mcpDeshabilitado()) return jsonOAuth({ error: 'temporarily_unavailable' }, 503)
  if (!permitir(`oauth:${ipDe(req)}`, LIMITES.ipPorMinutoOauth)) return demasiadas()
  try {
    const p = await leerParams(req)
    const cliente = await autenticarCliente(req.headers, p, `${mcpBaseUrl()}/api/oauth/token`)
    const grant = p.get('grant_type')

    if (grant === 'authorization_code') {
      const redirectUri = p.get('redirect_uri')
      const r = await canjearCodigo({
        codigo: p.get('code'), clienteId: cliente.id, redirectUri, verifier: p.get('code_verifier'),
        resource: p.get('resource'), asistente: etiquetaAsistente(cliente.nombre, redirectUri ?? ''),
      })
      return jsonOAuth(r, 200, CORS_PUBLICO)
    }
    if (grant === 'refresh_token') {
      const r = await rotar({ refresh: p.get('refresh_token'), clienteId: cliente.id, resource: p.get('resource') })
      return jsonOAuth(r, 200, CORS_PUBLICO)
    }
    throw new OAuthError('unsupported_grant_type', 'grant_type soportados: authorization_code, refresh_token')
  } catch (e) {
    return errorOAuth(e)
  }
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_PUBLICO })
}
