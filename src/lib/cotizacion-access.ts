import { isScopedPipelineRole } from '@/lib/deal-access'
import { usuariosVisibles } from '@/lib/equipo'
import type { Role } from '@/types'

// Alcance de cotizaciones para roles acotados (SELLER / TECHNICIAN con módulo
// habilitado), alineado con Pipeline (verTodoPipeline) y jerarquía comercial
// (supervisor ve su equipo, y cada vendedor ve también las cotizaciones de
// empresas asignadas a su cartera aunque las haya cargado Administración o un
// supervisor). Devuelve `null` cuando el usuario puede ver toda la org.
export async function cotizacionScopeWhere(
  db: any,
  payload: { userId: string; orgId: string; role: Role | string },
): Promise<Record<string, unknown> | null> {
  if (!isScopedPipelineRole(String(payload.role))) return null

  const me = await db.user.findUnique({
    where: { id: payload.userId },
    select: { verTodoPipeline: true },
  })
  if (me?.verTodoPipeline) return null

  const { ids, todaLaOrg } = await usuariosVisibles(db, payload)
  if (todaLaOrg) return null

  return {
    OR: [
      { userId: { in: ids } },
      { empresa: { ownerId: { in: ids } } },
    ],
  }
}
