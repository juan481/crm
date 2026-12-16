import { prisma } from '@/lib/db'
import type { Role } from '@/types'
import { LIMITES } from './config'
import { sha256 } from './crypto'
import type { McpContext, McpOrg } from './context'

// Roles que nunca operan el CRM interno (mismo criterio que getCurrentUser()).
const ROLES_PORTAL: Role[] = ['GREMIO', 'CLIENTE', 'SUPPORT_EXTERNAL']

/**
 * Organizaciones donde la persona puede trabajar HOY: su organización de
 * origen + las de OrganizationMembership, sin suspendidas y sin roles de
 * portal. Mismas reglas que resolveSession() en src/lib/auth.ts: si la
 * organización de ORIGEN está suspendida, no hay acceso a nada.
 * Devuelve null si la persona no puede usar el CRM (inactiva, origen suspendida).
 */
export async function orgsDeUsuario(userId: string): Promise<{ user: { id: string; email: string; name: string }; orgs: McpOrg[] } | null> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true, email: true, name: true, role: true, status: true,
      organization: { select: { id: true, name: true, suspended: true } },
      memberships: { select: { role: true, organization: { select: { id: true, name: true, suspended: true } } } },
    },
  })
  if (!u || u.status !== 'ACTIVE' || !u.organization || u.organization.suspended) return null

  const orgs: McpOrg[] = []
  const vistos = new Set<string>()
  const sumar = (o: { id: string; name: string; suspended: boolean }, role: Role) => {
    if (vistos.has(o.id) || o.suspended || ROLES_PORTAL.includes(role)) return
    vistos.add(o.id)
    orgs.push({ id: o.id, name: o.name, role })
  }
  sumar(u.organization, u.role as Role)
  for (const m of u.memberships) sumar(m.organization, m.role as Role)
  return { user: { id: u.id, email: u.email, name: u.name }, orgs }
}

type FilaConexion = {
  id: string; clienteId: string; userId: string; asistente: string
  orgActivaId: string | null; orgVenceAt: Date | null
  ventanaCuenta: number; ventanaInicio: Date; diaCuenta: number; diaInicio: Date
}

export type ResultadoAuth =
  | { ok: true; ctx: McpContext }
  | { ok: false; status: 401 | 403 | 429; error: string; retryAfterSeg?: number; motivo?: string }

/**
 * Valida un access token y cuenta el uso en UNA consulta atómica (UPDATE …
 * RETURNING): si el token no existe, venció o la conexión fue revocada, no
 * devuelve fila. Los contadores de minuto/día se reinician solos al pasar la
 * ventana. Después resuelve la persona y su organización de trabajo.
 */
export async function autenticar(accessToken: string, ip: string | null): Promise<ResultadoAuth> {
  const hash = sha256(accessToken)
  const filas = await prisma.$queryRaw<FilaConexion[]>`
    UPDATE "McpConexion" SET
      "ventanaCuenta" = CASE WHEN "ventanaInicio" <= now() - interval '1 minute' THEN 1 ELSE "ventanaCuenta" + 1 END,
      "ventanaInicio" = CASE WHEN "ventanaInicio" <= now() - interval '1 minute' THEN now() ELSE "ventanaInicio" END,
      "diaCuenta"     = CASE WHEN "diaInicio" <= now() - interval '1 day' THEN 1 ELSE "diaCuenta" + 1 END,
      "diaInicio"     = CASE WHEN "diaInicio" <= now() - interval '1 day' THEN now() ELSE "diaInicio" END,
      "orgVenceAt"    = CASE WHEN "orgVenceAt" > now() THEN now() + make_interval(hours => ${LIMITES.orgHoras}::int) ELSE "orgVenceAt" END,
      "lastUsedAt"    = now(),
      "lastIp"        = ${ip}
    WHERE "accessTokenHash" = ${hash} AND "revokedAt" IS NULL AND "accessExpiresAt" > now()
    RETURNING id, "clienteId", "userId", asistente, "orgActivaId", "orgVenceAt",
              "ventanaCuenta", "ventanaInicio", "diaCuenta", "diaInicio"
  `
  const c = filas[0]
  if (!c) return { ok: false, status: 401, error: 'invalid_token' }

  if (c.ventanaCuenta > LIMITES.porMinuto) {
    const seg = Math.max(1, 60 - Math.floor((Date.now() - new Date(c.ventanaInicio).getTime()) / 1000))
    return { ok: false, status: 429, error: 'Demasiadas solicitudes por minuto', retryAfterSeg: seg, motivo: 'minuto' }
  }
  if (c.diaCuenta > LIMITES.porDia) {
    const seg = Math.max(60, 86_400 - Math.floor((Date.now() - new Date(c.diaInicio).getTime()) / 1000))
    return { ok: false, status: 429, error: 'Se alcanzó el límite diario de solicitudes', retryAfterSeg: seg, motivo: 'dia' }
  }

  const datos = await orgsDeUsuario(c.userId)
  if (!datos) return { ok: false, status: 401, error: 'invalid_token' }
  if (datos.orgs.length === 0) return { ok: false, status: 403, error: 'Tu usuario no tiene acceso al CRM interno' }

  let org: McpOrg | null = null
  if (datos.orgs.length === 1) org = datos.orgs[0]
  else if (c.orgActivaId && c.orgVenceAt && new Date(c.orgVenceAt).getTime() > Date.now()) {
    org = datos.orgs.find((o) => o.id === c.orgActivaId) ?? null
  }

  return {
    ok: true,
    ctx: {
      conexionId: c.id, clienteId: c.clienteId, asistente: c.asistente,
      user: datos.user, orgs: datos.orgs, org, ip,
    },
  }
}

/** Fija la organización de trabajo de la conexión por LIMITES.orgHoras (renovable con el uso). */
export async function elegirOrg(conexionId: string, orgId: string) {
  await prisma.mcpConexion.update({
    where: { id: conexionId },
    data: { orgActivaId: orgId, orgVenceAt: new Date(Date.now() + LIMITES.orgHoras * 3600_000) },
  })
}

/** Cuenta una escritura confirmada; false = superó el tope de 10 minutos. */
export async function contarEscritura(conexionId: string): Promise<boolean> {
  const filas = await prisma.$queryRaw<{ escrituraCuenta: number }[]>`
    UPDATE "McpConexion" SET
      "escrituraCuenta" = CASE WHEN "escrituraInicio" <= now() - interval '10 minutes' THEN 1 ELSE "escrituraCuenta" + 1 END,
      "escrituraInicio" = CASE WHEN "escrituraInicio" <= now() - interval '10 minutes' THEN now() ELSE "escrituraInicio" END
    WHERE id = ${conexionId}
    RETURNING "escrituraCuenta"
  `
  return (filas[0]?.escrituraCuenta ?? Infinity) <= LIMITES.escriturasPor10Min
}
