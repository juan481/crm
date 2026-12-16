import { NextResponse } from 'next/server'
import { MCP_SCOPE, mcpBaseUrl, mcpIssuer, mcpResource } from '@/lib/mcp/config'
import { CORS_PUBLICO } from '@/lib/mcp/http'

// RFC 9728 — Protected Resource Metadata del servidor MCP. Servido en
// /.well-known/oauth-protected-resource y …/api/mcp (rewrite en next.config.js).
export const dynamic = 'force-dynamic'

export function GET() {
  return NextResponse.json({
    resource: mcpResource(),
    authorization_servers: [mcpIssuer()],
    scopes_supported: [MCP_SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'JustCRM',
    resource_documentation: `${mcpBaseUrl()}/mi-perfil/asistentes-ia`,
  }, { headers: { ...CORS_PUBLICO, 'Cache-Control': 'public, max-age=3600' } })
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_PUBLICO })
}
