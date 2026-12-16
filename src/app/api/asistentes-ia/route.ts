import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { getCurrentUser } from '@/lib/auth'
import { getMcpContext } from '@/lib/mcp/context'
import { mcpDeshabilitado, mcpResource } from '@/lib/mcp/config'
import { esAdmin, usuariosDeOrg } from '@/lib/mcp/gestion'

// Asistentes IA conectados: los propios, más (ADMIN/SUPER_ADMIN) los de la
// gente de la organización activa, y la actividad reciente.
export const dynamic = 'force-dynamic'

const selectConexion = {
  id: true, asistente: true, createdAt: true, lastUsedAt: true, lastIp: true,
  revokedAt: true, revokedMotivo: true, refreshExpiresAt: true,
  user: { select: { id: true, name: true, email: true } },
} as const

export async function GET() {
  if (getMcpContext()) return NextResponse.json({ error: 'No disponible para asistentes' }, { status: 403 })
  const u = await getCurrentUser()
  if (!u) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })

  const hace30 = new Date(Date.now() - 30 * 86_400_000)
  const vigente = { OR: [{ revokedAt: null, refreshExpiresAt: { gt: new Date() } }, { revokedAt: { gt: hace30 } }] }
  const admin = esAdmin(u)

  const [propias, deOrg, actividad] = await Promise.all([
    prisma.mcpConexion.findMany({ where: { userId: u.userId, ...vigente }, select: selectConexion, orderBy: { createdAt: 'desc' }, take: 50 }),
    admin
      ? prisma.mcpConexion.findMany({
          where: { userId: { not: u.userId }, user: usuariosDeOrg(u.orgId), ...vigente },
          select: selectConexion, orderBy: { createdAt: 'desc' }, take: 200,
        })
      : Promise.resolve([]),
    prisma.mcpActividad.findMany({
      where: admin ? { organizationId: u.orgId } : { userId: u.userId },
      select: { id: true, createdAt: true, asistente: true, herramienta: true, tipo: true, ok: true, resumen: true, userId: true },
      orderBy: { createdAt: 'desc' }, take: 100,
    }),
  ])

  const ids = Array.from(new Set(actividad.map((a) => a.userId)))
  const nombres = Object.fromEntries(
    (await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((x) => [x.id, x.name]),
  )

  return NextResponse.json({
    urlConector: mcpResource(),
    habilitado: !mcpDeshabilitado(),
    admin,
    propias,
    deOrg,
    actividad: actividad.map((a) => ({ ...a, usuario: nombres[a.userId] ?? '—' })),
  }, { headers: { 'Cache-Control': 'no-store' } })
}
