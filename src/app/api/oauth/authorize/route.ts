import { NextRequest, NextResponse } from 'next/server'
import { LIMITES, mcpBaseUrl, mcpDeshabilitado, mcpSecret } from '@/lib/mcp/config'
import { ipDe, leerBodyLimitado, permitir } from '@/lib/mcp/guard'
import { SIN_CACHE } from '@/lib/mcp/http'
import { ticketValido, urlRespuesta, usuarioLogueado, validarPedido } from '@/lib/mcp/authorize'
import { orgsDeUsuario } from '@/lib/mcp/session'
import { conexionesActivas, crearCodigo } from '@/lib/mcp/tokens'

// Recibe la decisión de la pantalla /oauth/authorize ("Permitir" / "Cancelar").
// Vuelve a validar TODO (no confía en nada de lo que mostró la pantalla) y
// exige: mismo origen, sesión del CRM y un ticket firmado para esta persona y
// este pedido exacto.
export const dynamic = 'force-dynamic'

function pantallaError(mensaje: string, status = 400) {
  const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>JustCRM</title></head>
<body style="font-family:system-ui,sans-serif;background:#f1f4f8;display:grid;place-items:center;min-height:100vh;margin:0">
<div style="background:#fff;border:1px solid #d6dde5;border-radius:20px;padding:32px;max-width:420px">
<h1 style="font-size:18px;margin:0 0 8px">No se pudo conectar el asistente</h1>
<p style="color:#40484f;font-size:14px;margin:0">${mensaje.replace(/[<>&"]/g, '')}</p></div></body></html>`
  return new NextResponse(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...SIN_CACHE, 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" } })
}

const irA = (url: string) => NextResponse.redirect(url, { status: 303, headers: SIN_CACHE })

export async function POST(req: NextRequest) {
  if (mcpDeshabilitado() || !mcpSecret()) return pantallaError('El conector está pausado. Probá más tarde.', 503)
  if (!permitir(`authz:${ipDe(req)}`, LIMITES.autorizacionesPorHoraIp, 3_600_000)) {
    return pantallaError('Demasiados intentos. Esperá un rato y volvé a probar.', 429)
  }

  // CSRF: el formulario sólo puede venir de esta misma pantalla.
  const origin = req.headers.get('origin')
  const sitio = req.headers.get('sec-fetch-site')
  if (!origin || (origin !== mcpBaseUrl() && origin !== req.nextUrl.origin) || (sitio && sitio !== 'same-origin')) {
    return pantallaError('Solicitud no permitida.', 403)
  }

  const raw = await leerBodyLimitado(req, LIMITES.bodyMaxOauth)
  if (raw === null) return pantallaError('Solicitud demasiado grande.', 413)
  const p = new URLSearchParams(raw)

  const v = await validarPedido(p)
  if (!v.ok) return 'pantalla' in v ? pantallaError(v.pantalla) : irA(v.redirect)
  const { pedido } = v

  const user = await usuarioLogueado()
  if (!user) return pantallaError('Tu sesión del CRM se cerró. Volvé a conectar el asistente desde el principio.', 401)
  if (!ticketValido(p.get('ticket'), user.id, pedido)) {
    return pantallaError('La pantalla de autorización venció. Volvé a conectar el asistente desde el principio.')
  }

  if (p.get('decision') !== 'permitir') {
    return irA(urlRespuesta(pedido.redirectUri, { error: 'access_denied', error_description: 'La persona canceló la conexión', state: pedido.state }))
  }

  const datos = await orgsDeUsuario(user.id)
  if (!datos || !datos.orgs.length) return pantallaError('Tu usuario no tiene acceso a ninguna organización del CRM.', 403)
  if (await conexionesActivas(user.id) >= LIMITES.conexionesPorUsuario) {
    return pantallaError(`Ya tenés ${LIMITES.conexionesPorUsuario} asistentes conectados. Revocá alguno en el CRM (Asistentes IA) y volvé a probar.`, 409)
  }

  const code = await crearCodigo({
    clienteId: pedido.cliente.id, userId: user.id, redirectUri: pedido.redirectUri,
    codeChallenge: pedido.codeChallenge, resource: pedido.resource,
  })
  return irA(urlRespuesta(pedido.redirectUri, { code, state: pedido.state }))
}
