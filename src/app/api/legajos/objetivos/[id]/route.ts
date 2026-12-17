import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser, canAccess } from '@/lib/auth'
import { roleHasModule } from '@/lib/module-access'
import { prisma } from '@/lib/db'
import { sanitizeLegajosFranjas, sanitizeObjetivoColor } from '@/lib/legajos-turnos'

export const dynamic = 'force-dynamic'

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (!(await roleHasModule(payload.orgId, payload.role, 'legajos'))) {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const db = prisma as any
    const existing = await db.objetivoSeguridad.findFirst({
      where: { id: params.id, organizationId: payload.orgId },
      select: { id: true },
    })
    if (!existing) return NextResponse.json({ error: 'Objetivo no encontrado' }, { status: 404 })

    const body = await req.json().catch(() => null)
    if (!body) return NextResponse.json({ error: 'Body inválido' }, { status: 400 })

    const data: Record<string, unknown> = {}
    if (body.nombre !== undefined) {
      const nombre = typeof body.nombre === 'string' ? body.nombre.trim() : ''
      if (!nombre) return NextResponse.json({ error: 'El nombre no puede quedar vacío' }, { status: 400 })
      data.nombre = nombre
    }
    if (body.color !== undefined) data.color = sanitizeObjetivoColor(body.color)
    if (body.franjas !== undefined) data.franjas = sanitizeLegajosFranjas(body.franjas)
    if (body.activo !== undefined) data.activo = Boolean(body.activo)
    if (body.empresaId !== undefined) {
      if (!body.empresaId) {
        data.empresaId = null
      } else {
        const emp = await db.empresa.findFirst({
          where: { id: String(body.empresaId), organizationId: payload.orgId },
          select: { id: true },
        })
        if (!emp) return NextResponse.json({ error: 'Empresa no encontrada' }, { status: 400 })
        data.empresaId = emp.id
      }
    }

    const updated = await db.objetivoSeguridad.update({
      where: { id: existing.id },
      data,
      include: {
        empresa: { select: { id: true, name: true, city: true, isCliente: true } },
      },
    })

    return NextResponse.json({
      data: { ...updated, franjas: sanitizeLegajosFranjas(updated.franjas) },
    })
  } catch (error) {
    console.error('[LEGAJOS OBJETIVO PATCH]', error)
    return NextResponse.json({ error: 'Error al actualizar el objetivo' }, { status: 500 })
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (!canAccess(payload.role, 'ADMIN') || !(await roleHasModule(payload.orgId, payload.role, 'legajos'))) {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const db = prisma as any
    const existing = await db.objetivoSeguridad.findFirst({
      where: { id: params.id, organizationId: payload.orgId },
      select: { id: true },
    })
    if (!existing) return NextResponse.json({ error: 'Objetivo no encontrado' }, { status: 404 })

    await db.objetivoSeguridad.delete({ where: { id: existing.id } })
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[LEGAJOS OBJETIVO DELETE]', error)
    return NextResponse.json({ error: 'Error al eliminar el objetivo' }, { status: 500 })
  }
}
