import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUserAny } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { esEmpresaPropia } from '@/lib/cotizacion-destinatario'

export const dynamic = 'force-dynamic'

const NOMBRE_GENERICO = /^(sin nombre|cliente( sin nombre| nuevo)?|consumidor final( \d+)?|particular|desconocido|n\/?a|varios|prueba|test)$/i

function clean(s: unknown): string | null {
  if (typeof s !== 'string') return null
  const t = s.trim()
  return t.length > 0 ? t : null
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const payload = await getCurrentUserAny()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (payload.role !== 'GREMIO') return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })

    const db = prisma as any
    const existing = await db.gremioCliente.findFirst({
      where: { id: params.id, organizationId: payload.orgId, userId: payload.userId },
    })
    if (!existing) return NextResponse.json({ error: 'Cliente no encontrado' }, { status: 404 })

    const body = await req.json().catch(() => null)
    if (!body) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })

    const data: Record<string, string | null> = {}
    if (body.nombre !== undefined) {
      const nombre = clean(body.nombre)
      if (!nombre || nombre.length < 2 || NOMBRE_GENERICO.test(nombre)) {
        return NextResponse.json({ error: 'Ingresá un nombre de cliente válido' }, { status: 400 })
      }
      const org = await db.organization.findUnique({ where: { id: payload.orgId }, select: { name: true, crmName: true } })
      if (org && esEmpresaPropia(nombre, org)) {
        return NextResponse.json({ error: 'No podés usar el nombre de la propia empresa' }, { status: 400 })
      }
      data.nombre = nombre
    }
    if (body.contacto !== undefined) data.contacto = clean(body.contacto)
    if (body.telefono !== undefined) data.telefono = clean(body.telefono)
    if (body.email !== undefined) data.email = clean(body.email)?.toLowerCase() ?? null
    if (body.cuit !== undefined) data.cuit = clean(body.cuit)
    if (body.localidad !== undefined) data.localidad = clean(body.localidad)
    if (body.notas !== undefined) data.notas = clean(body.notas)

    const updated = await db.gremioCliente.update({
      where: { id: existing.id },
      data,
    })

    return NextResponse.json({ data: updated })
  } catch (error) {
    console.error('[GREMIO CLIENTE PATCH]', error)
    return NextResponse.json({ error: 'Error al actualizar el cliente' }, { status: 500 })
  }
}
