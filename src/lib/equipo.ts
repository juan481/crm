import { canAccess } from '@/lib/auth'
import type { Role } from '@/types'

// ¿De quién puede ver la ACTIVIDAD un usuario? (Mi día del equipo, reportes)
// — pedido de Abba, dic. 2026: un Gerente Comercial / Supervisor ve a sus
// vendedores; no todos los gerentes ven todos los sectores.
//
//  - SUPER_ADMIN (dirección): toda la org.
//  - Cualquiera con supervisados (User.supervisorId = él): él + su árbol.
//  - El resto: sólo él mismo.
//
// ADMIN NO ve a todos por ser ADMIN — sólo a quien tenga a cargo. Esto no
// toca los permisos de módulo (canAccess/roleHasModule), que siguen igual.

export async function usuariosVisibles(
  db: any,
  viewer: { userId: string; orgId: string; role: Role | string },
): Promise<{ ids: string[]; todaLaOrg: boolean }> {
  if (viewer.role === 'SUPER_ADMIN') {
    const all = await db.user.findMany({
      where: { organizationId: viewer.orgId, status: 'ACTIVE', role: { notIn: ['GREMIO', 'CLIENTE', 'SUPPORT_EXTERNAL'] } },
      select: { id: true },
    })
    return { ids: all.map((u: { id: string }) => u.id), todaLaOrg: true }
  }

  const ids = new Set<string>([viewer.userId])
  let frontera = [viewer.userId]
  // Árbol de supervisión, con tope de profundidad por si alguien arma un ciclo.
  for (let nivel = 0; nivel < 6 && frontera.length > 0; nivel++) {
    const hijos = await db.user.findMany({
      where: { organizationId: viewer.orgId, supervisorId: { in: frontera }, status: 'ACTIVE' },
      select: { id: true },
    })
    frontera = hijos.map((h: { id: string }) => h.id).filter((id: string) => !ids.has(id))
    frontera.forEach(id => ids.add(id))
  }
  return { ids: Array.from(ids), todaLaOrg: false }
}

/** ¿Puede ver el detalle de actividad de `targetUserId`? */
export async function puedeVerActividadDe(
  db: any,
  viewer: { userId: string; orgId: string; role: Role | string },
  targetUserId: string,
): Promise<boolean> {
  if (targetUserId === viewer.userId) return true
  const { ids } = await usuariosVisibles(db, viewer)
  return ids.includes(targetUserId)
}

/** Sólo dirección (SUPER_ADMIN) configura jerarquía y sectores. */
export function puedeConfigurarEquipo(role: Role | string): boolean {
  return canAccess(role as Role, 'SUPER_ADMIN')
}
