import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUserAny } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { resolveOrCreateGremioCliente, type GremioClienteInput } from '@/lib/gremio-clientes'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const payload = await getCurrentUserAny()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (payload.role !== 'GREMIO') return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })

    const db = prisma as any
    // Scopeado estrictamente al técnico logueado — nunca ve clientes de Abba ni de otros técnicos.
    const clientes = await db.gremioCliente.findMany({
      where: { organizationId: payload.orgId, userId: payload.userId },
      include: {
        _count: { select: { cotizaciones: true, pedidos: true } },
      },
      orderBy: { nombre: 'asc' },
    })

    return NextResponse.json({ data: clientes })
  } catch (error) {
    console.error('[GREMIO CLIENTES GET]', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const payload = await getCurrentUserAny()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (payload.role !== 'GREMIO') return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })

    const body = (await req.json().catch(() => null)) as GremioClienteInput | null
    if (!body) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })

    const db = prisma as any
    const res = await resolveOrCreateGremioCliente(db, payload.orgId, payload.userId, { nuevoCliente: body })
    if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status })

    return NextResponse.json({ data: res.cliente }, { status: 201 })
  } catch (error) {
    console.error('[GREMIO CLIENTES POST]', error)
    return NextResponse.json({ error: 'Error al guardar el cliente' }, { status: 500 })
  }
}
