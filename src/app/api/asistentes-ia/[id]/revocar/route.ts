import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { getCurrentUser } from '@/lib/auth'
import { getMcpContext } from '@/lib/mcp/context'
import { puedeGestionar } from '@/lib/mcp/gestion'
import { revocarConexion } from '@/lib/mcp/tokens'

// Revoca un asistente conectado. Efecto inmediato: el próximo pedido del
// asistente ya falla (el token se valida contra la base en cada llamada).
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  if (getMcpContext()) return NextResponse.json({ error: 'No disponible para asistentes' }, { status: 403 })
  const u = await getCurrentUser()
  if (!u) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(params.id)) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })

  const con = await prisma.mcpConexion.findUnique({ where: { id: params.id }, select: { id: true, userId: true, asistente: true, revokedAt: true } })
  if (!con || !(await puedeGestionar(u, con))) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })
  if (con.revokedAt) return NextResponse.json({ ok: true })

  const propia = con.userId === u.userId
  await revocarConexion(con.id, u.userId, propia ? 'Revocada por la persona' : `Revocada por ${u.email}`)
  await prisma.mcpActividad.create({
    data: {
      conexionId: con.id, userId: con.userId, organizationId: u.orgId, asistente: con.asistente,
      herramienta: 'revocar_acceso', tipo: 'revocacion', ok: true,
      resumen: propia ? 'Acceso revocado desde el CRM' : `Acceso revocado desde el CRM por ${u.email}`,
      ip: req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? null,
    },
  })
  return NextResponse.json({ ok: true })
}
