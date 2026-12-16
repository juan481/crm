// Configuración del servidor MCP (asistentes IA). Ver docs/MCP-ASISTENTES.md.
//
// La URL pública es la identidad OAuth del CRM (issuer) y la del recurso
// protegido (/api/mcp): tiene que ser estable y exactamente la misma que ven
// los asistentes, por eso sale de una variable propia y no del Host de cada
// request (que un cliente podría manipular).

const FALLBACK_URL = 'https://crm.justcreate.com.ar'

export function mcpBaseUrl(): string {
  const raw = process.env.MCP_PUBLIC_URL || FALLBACK_URL
  return raw.trim().replace(/\/+$/, '').toLowerCase()
}

/** issuer OAuth (RFC 8414) — sin path. */
export const mcpIssuer = () => mcpBaseUrl()
/** Identificador canónico del recurso protegido (RFC 8707 / RFC 9728). */
export const mcpResource = () => `${mcpBaseUrl()}/api/mcp`

export const MCP_SCOPE = 'crm'

// Secreto para firmar códigos de confirmación y el formulario de
// autorización. Sin él (o si es corto) el MCP se apaga solo: preferimos
// "no anda" a "anda sin firma".
export function mcpSecret(): string | null {
  const s = process.env.MCP_SECRET
  return s && s.length >= 32 ? s : null
}

/** Apagado de emergencia: MCP_DISABLED=1 en Vercel → todo responde 503. */
export const mcpDeshabilitado = () => process.env.MCP_DISABLED === '1'

// Límites. Pensados para que un asistente en loop (o alguien que le tira
// miles de pedidos) nunca pueda tirar abajo el CRM: primero se corta en
// memoria por IP (sin tocar la base), después por conexión en la misma
// consulta que valida el token, y las escrituras tienen su propio tope.
export const LIMITES = {
  // Por conexión (persona + asistente), contado en la base.
  porMinuto: 60,
  porDia: 3000,
  escriturasPor10Min: 30,
  // Por IP, en memoria de cada instancia (primera barrera, barata).
  ipPorMinutoMcp: 180,
  ipPorMinutoOauth: 40,
  // Registro dinámico de asistentes: por IP, contado en la base.
  registrosPorHoraIp: 10,
  // Autorizaciones (pantalla de consentimiento) por IP.
  autorizacionesPorHoraIp: 30,
  // Tamaños.
  bodyMaxMcp: 64 * 1024,
  bodyMaxOauth: 16 * 1024,
  respuestaMaxChars: 8000,
  // Conexiones activas por persona.
  conexionesPorUsuario: 10,
  // Tiempos.
  accessTtlSeg: 60 * 60,
  refreshTtlDias: 30,
  codigoTtlSeg: 5 * 60,
  consentimientoTtlSeg: 10 * 60,
  confirmacionTtlSeg: 10 * 60,
  orgHoras: 12,
  toolTimeoutMs: 20_000,
  // Gracia para reintentos de refresh (red caída justo al rotar): dentro de
  // esta ventana el token anterior da invalid_grant sin revocar la conexión.
  refreshGraciaSeg: 60,
} as const

// Orígenes de navegador aceptados en /api/mcp (spec: validar Origin contra
// DNS rebinding). Los asistentes llaman desde sus servidores, sin Origin;
// si viene uno, tiene que ser de esta lista o de MCP_ALLOWED_ORIGINS.
const ORIGENES_BASE = [
  'https://claude.ai',
  'https://chatgpt.com',
  'https://chat.openai.com',
  'https://gemini.google.com',
]

export function origenPermitido(origin: string | null): boolean {
  if (!origin) return true
  const o = origin.trim().toLowerCase().replace(/\/+$/, '')
  if (o === mcpBaseUrl()) return true
  const extra = (process.env.MCP_ALLOWED_ORIGINS ?? '')
    .split(',').map((s) => s.trim().toLowerCase().replace(/\/+$/, '')).filter(Boolean)
  return ORIGENES_BASE.includes(o) || extra.includes(o)
}
