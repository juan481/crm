import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser, canAccess } from '@/lib/auth'
import { roleHasModule } from '@/lib/module-access'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

const VALID_STATUSES = ['PENDIENTE', 'CONFIRMADO', 'ENTREGADO', 'CANCELADO']

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (
      !canAccess(payload.role, 'SELLER') &&
      !(await roleHasModule(payload.orgId, payload.role, 'portal-gremio'))
    ) {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const body = await req.json().catch(() => null)
    if (!body || typeof body.status !== 'string' || !VALID_STATUSES.includes(body.status)) {
      return NextResponse.json({ error: 'Estado inválido' }, { status: 400 })
    }

    const db = prisma as any
    const existing = await db.pedido.findFirst({
      where: { id: params.id, organizationId: payload.orgId },
      select: { id: true },
    })
    if (!existing) return NextResponse.json({ error: 'Pedido no encontrado' }, { status: 404 })

    const updated = await db.pedido.update({
      where: { id: existing.id },
      data: { status: body.status },
    })

    return NextResponse.json({ data: updated })
  } catch (error) {
    console.error('[PORTAL GREMIO PEDIDO PATCH]', error)
    return NextResponse.json({ error: 'Error al actualizar el pedido' }, { status: 500 })
  }
}
