import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUserAny } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

const VALID_STATUSES = ['ENVIADA', 'ACEPTADA', 'RECHAZADA']

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  try {
    const payload = await getCurrentUserAny()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (payload.role !== 'GREMIO') return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })

    const db = prisma as any
    const cotizacion = await db.gremioCotizacion.findFirst({
      where: { id: params.id, organizationId: payload.orgId, userId: payload.userId },
      include: {
        gremioCliente: true,
        pedido: { select: { id: true, number: true, status: true } },
        user: { select: { name: true, email: true } },
      },
    })
    if (!cotizacion) return NextResponse.json({ error: 'Cotización no encontrada' }, { status: 404 })

    return NextResponse.json({ data: cotizacion })
  } catch (error) {
    console.error('[GREMIO COTIZACION GET]', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const payload = await getCurrentUserAny()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (payload.role !== 'GREMIO') return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })

    const db = prisma as any
    const existing = await db.gremioCotizacion.findFirst({
      where: { id: params.id, organizationId: payload.orgId, userId: payload.userId },
      select: { id: true },
    })
    if (!existing) return NextResponse.json({ error: 'Cotización no encontrada' }, { status: 404 })

    const body = await req.json().catch(() => null)
    if (!body) return NextResponse.json({ error: 'Body inválido' }, { status: 400 })

    const data: Record<string, unknown> = {}
    if (typeof body.status === 'string' && VALID_STATUSES.includes(body.status)) {
      data.status = body.status
    }
    if (body.notes !== undefined) {
      data.notes = typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null
    }

    const updated = await db.gremioCotizacion.update({
      where: { id: existing.id },
      data,
    })

    return NextResponse.json({ data: updated })
  } catch (error) {
    console.error('[GREMIO COTIZACION PATCH]', error)
    return NextResponse.json({ error: 'Error al actualizar la cotización' }, { status: 500 })
  }
}
