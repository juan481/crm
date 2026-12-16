import { createClient } from '@/lib/supabase/server'
import { prisma } from '@/lib/db'
import { LIMITES, mcpIssuer, mcpSecret } from './config'
import { challengeValido, hmac, igualSeguro } from './crypto'
import { OAuthError, redirectCoincide, resolverCliente } from './oauth-clients'
import { resourceValido } from './tokens'

// Validación de un pedido de autorización (GET de la pantalla y POST del
// consentimiento usan exactamente lo mismo).
//
// Orden importante: primero cliente y redirect_uri. Si alguno falla se
// muestra el error EN PANTALLA y nunca se redirige (si no, cualquiera podría
// usar el CRM como redireccionador abierto). Recién con el redirect_uri
// validado, los demás errores vuelven al asistente por redirect con `iss`.

export interface PedidoAutorizacion {
  cliente: Awaited<ReturnType<typeof resolverCliente>>
  redirectUri: string
  state: string | null
  codeChallenge: string
  resource: string
}

export type ResultadoValidacion =
  | { ok: true; pedido: PedidoAutorizacion }
  | { ok: false; pantalla: string }
  | { ok: false; redirect: string }

export function urlRespuesta(redirectUri: string, params: Record<string, string | null | undefined>): string {
  const u = new URL(redirectUri)
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v)
  u.searchParams.set('iss', mcpIssuer()) // RFC 9207
  return u.toString()
}

export async function validarPedido(p: URLSearchParams): Promise<ResultadoValidacion> {
  let cliente
  try {
    cliente = await resolverCliente(p.get('client_id'))
  } catch (e) {
    return { ok: false, pantalla: e instanceof OAuthError ? e.description : 'No se pudo identificar al asistente.' }
  }
  const redirectUri = p.get('redirect_uri') ?? (cliente.redirectUris.length === 1 ? cliente.redirectUris[0] : '')
  if (!redirectUri || !redirectCoincide(cliente.redirectUris, redirectUri)) {
    return { ok: false, pantalla: 'La dirección de retorno del asistente no coincide con la registrada.' }
  }
  const state = p.get('state')
  if (state && state.length > 500) return { ok: false, pantalla: 'Parámetro state demasiado largo.' }
  const error = (error: string, desc: string) => ({ ok: false as const, redirect: urlRespuesta(redirectUri, { error, error_description: desc, state }) })

  if (p.get('response_type') !== 'code') return error('unsupported_response_type', 'Sólo response_type=code')
  if (p.get('code_challenge_method') !== 'S256' || !challengeValido(p.get('code_challenge'))) {
    return error('invalid_request', 'PKCE S256 obligatorio')
  }
  let resource: string
  try { resource = resourceValido(p.get('resource')) } catch { return error('invalid_target', 'resource no corresponde a este servidor') }

  return { ok: true, pedido: { cliente, redirectUri, state, codeChallenge: p.get('code_challenge')!, resource } }
}

/** Usuario logueado en el CRM (verificado contra Supabase, no sólo la cookie). */
export async function usuarioLogueado() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  return prisma.user.findUnique({
    where: { supabaseId: user.id },
    select: { id: true, name: true, email: true, status: true, forcePasswordChange: true },
  })
}

// Firma del formulario de consentimiento: ata la decisión a ESTA persona y a
// ESTE pedido exacto, y vence. Evita CSRF y que un formulario viejo se reuse.
function baseTicket(userId: string, p: PedidoAutorizacion, vence: number) {
  return ['consent', userId, p.cliente.id, p.redirectUri, p.codeChallenge, p.resource, p.state ?? '', vence].join('|')
}

export function ticketConsentimiento(userId: string, p: PedidoAutorizacion): string {
  const vence = Math.floor(Date.now() / 1000) + LIMITES.consentimientoTtlSeg
  return `${vence}.${hmac(mcpSecret()!, baseTicket(userId, p, vence))}`
}

export function ticketValido(ticket: string | null, userId: string, p: PedidoAutorizacion): boolean {
  const m = /^(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(ticket ?? '')
  if (!m || !mcpSecret()) return false
  const vence = Number(m[1])
  if (vence < Math.floor(Date.now() / 1000)) return false
  return igualSeguro(hmac(mcpSecret()!, baseTicket(userId, p, vence)), m[2])
}
