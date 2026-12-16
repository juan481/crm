import { prisma } from '@/lib/db'
import type { AuthPayload } from '@/types'

// Gestión de asistentes conectados desde el CRM (pantalla Mi perfil → Asistentes IA).
// Cada persona ve y revoca las suyas. SUPER_ADMIN y ADMIN además ven y revocan
// las de la gente de su organización activa, y la actividad de esa organización.

export const esAdmin = (u: AuthPayload) => u.role === 'SUPER_ADMIN' || u.role === 'ADMIN'

/** Filtro Prisma: usuarios que pertenecen a la organización (origen o membresía). */
export const usuariosDeOrg = (orgId: string) => ({
  OR: [{ organizationId: orgId }, { memberships: { some: { organizationId: orgId } } }],
})

export async function puedeGestionar(u: AuthPayload, conexion: { userId: string }): Promise<boolean> {
  if (conexion.userId === u.userId) return true
  if (!esAdmin(u)) return false
  const enOrg = await prisma.user.count({ where: { id: conexion.userId, ...usuariosDeOrg(u.orgId) } })
  return enOrg > 0
}
