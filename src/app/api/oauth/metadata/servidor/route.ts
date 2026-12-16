import { NextResponse } from 'next/server'
import { MCP_SCOPE, mcpBaseUrl, mcpIssuer } from '@/lib/mcp/config'
import { CORS_PUBLICO } from '@/lib/mcp/http'

// RFC 8414 — metadata del servidor de autorización OAuth 2.1 del CRM.
// Servido en /.well-known/oauth-authorization-server (rewrite en next.config.js).
export const dynamic = 'force-dynamic'

export function GET() {
  const base = mcpBaseUrl()
  return NextResponse.json({
    issuer: mcpIssuer(),
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/api/oauth/token`,
    registration_endpoint: `${base}/api/oauth/register`,
    revocation_endpoint: `${base}/api/oauth/revoke`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic', 'private_key_jwt'],
    token_endpoint_auth_signing_alg_values_supported: ['RS256', 'PS256', 'ES256'],
    revocation_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic', 'private_key_jwt'],
    scopes_supported: [MCP_SCOPE],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${base}/mi-perfil/asistentes-ia`,
  }, { headers: { ...CORS_PUBLICO, 'Cache-Control': 'public, max-age=3600' } })
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_PUBLICO })
}
