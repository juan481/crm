import { NextResponse } from 'next/server'
import { getCurrentUser, canAccess } from '@/lib/auth'
import { roleHasModule } from '@/lib/module-access'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (
      !canAccess(payload.role, 'SELLER') &&
      !(await roleHasModule(payload.orgId, payload.role, 'portal-gremio'))
    ) {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const db = prisma as any
    const [tecnicos, clientes, cotizaciones, pedidos] = await Promise.all([
      db.user.findMany({
        where: { organizationId: payload.orgId, role: 'GREMIO', status: { not: 'DELETED' } },
        select: {
          id: true,
          name: true,
          email: true,
          status: true,
          createdAt: true,
          _count: {
            select: {
              gremioClientes: true,
              gremioCotizaciones: true,
              pedidosComoAutor: true,
            },
          },
        },
        orderBy: { name: 'asc' },
      }),
      db.gremioCliente.findMany({
        where: { organizationId: payload.orgId },
        include: {
          user: { select: { id: true, name: true, email: true } },
          empresa: { select: { id: true, name: true } },
          _count: { select: { cotizaciones: true, pedidos: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      db.gremioCotizacion.findMany({
        where: { organizationId: payload.orgId },
        include: {
          user: { select: { id: true, name: true, email: true } },
          gremioCliente: { select: { id: true, nombre: true, localidad: true, telefono: true, email: true, empresaId: true } },
          pedido: { select: { id: true, number: true, status: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 300,
      }),
      db.pedido.findMany({
        where: { organizationId: payload.orgId },
        include: {
          user: { select: { id: true, name: true, email: true } },
          gremioCliente: { select: { id: true, nombre: true, localidad: true, telefono: true, empresaId: true } },
          items: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 300,
      }),
    ])

    return NextResponse.json({
      data: { tecnicos, clientes, cotizaciones, pedidos },
    })
  } catch (error) {
    console.error('[PORTAL GREMIO ADMIN GET]', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
