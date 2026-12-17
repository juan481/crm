import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { roleHasModule } from '@/lib/module-access'
import { prisma } from '@/lib/db'
import { sanitizeLegajosFranjas, sanitizeObjetivoColor } from '@/lib/legajos-turnos'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (!(await roleHasModule(payload.orgId, payload.role, 'legajos'))) {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const db = prisma as any
    const [objetivos, empresas] = await Promise.all([
      db.objetivoSeguridad.findMany({
        where: { organizationId: payload.orgId },
        include: {
          empresa: { select: { id: true, name: true, city: true, isCliente: true } },
        },
        orderBy: [{ activo: 'desc' }, { createdAt: 'asc' }],
      }),
      db.empresa.findMany({
        where: { organizationId: payload.orgId, esProveedor: false },
        select: { id: true, name: true, city: true, isCliente: true },
        orderBy: [{ isCliente: 'desc' }, { name: 'asc' }],
        take: 400,
      }),
    ])

    const formatted = objetivos.map((o: any) => ({
      ...o,
      franjas: sanitizeLegajosFranjas(o.franjas),
    }))

    return NextResponse.json({ data: { objetivos: formatted, empresas } })
  } catch (error) {
    console.error('[LEGAJOS OBJETIVOS GET]', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (!(await roleHasModule(payload.orgId, payload.role, 'legajos'))) {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const body = await req.json().catch(() => null)
    const nombre = typeof body?.nombre === 'string' ? body.nombre.trim() : ''
    if (!nombre) {
      return NextResponse.json({ error: 'El nombre del objetivo es obligatorio' }, { status: 400 })
    }

    const db = prisma as any
    let empresaId: string | null = null
    if (typeof body?.empresaId === 'string' && body.empresaId.trim()) {
      const emp = await db.empresa.findFirst({
        where: { id: body.empresaId.trim(), organizationId: payload.orgId },
        select: { id: true },
      })
      if (!emp) return NextResponse.json({ error: 'Empresa no encontrada' }, { status: 400 })
      empresaId = emp.id
    }

    const color = sanitizeObjetivoColor(body?.color)
    const franjas = sanitizeLegajosFranjas(body?.franjas)

    const objetivo = await db.objetivoSeguridad.create({
      data: {
        organizationId: payload.orgId,
        nombre,
        color,
        empresaId,
        franjas,
        activo: true,
      },
      include: {
        empresa: { select: { id: true, name: true, city: true, isCliente: true } },
      },
    })

    return NextResponse.json({ data: { ...objetivo, franjas } }, { status: 201 })
  } catch (error) {
    console.error('[LEGAJOS OBJETIVOS POST]', error)
    return NextResponse.json({ error: 'Error al crear el objetivo' }, { status: 500 })
  }
}
