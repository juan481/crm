import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { roleHasModule } from '@/lib/module-access'
import { prisma } from '@/lib/db'
import { resolverDestinatarioCotizacion, type NuevoClienteInput } from '@/lib/cotizacion-destinatario'

export const dynamic = 'force-dynamic'

class Rechazado extends Error {
  constructor(message: string, public status: number) { super(message) }
}

// Alta de cliente desde el paso "Destinatario" del cotizador — pedido de
// Abba (dic. 2026): si la empresa no existe, crearla ahí mismo, con su
// contacto, sin duplicar lo que ya está cargado. Usa la MISMA lógica que el
// guardado de la cotización (resolverDestinatarioCotizacion): si el nombre
// ya existe con otra grafía, devuelve la existente en vez de crear otra.
export async function POST(req: NextRequest) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (
      !['SUPER_ADMIN', 'ADMIN', 'SELLER'].includes(payload.role) &&
      !(await roleHasModule(payload.orgId, payload.role, 'cotizador'))
    ) {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const body = await req.json().catch(() => null) as { nuevoCliente?: NuevoClienteInput } | null
    const nc = body?.nuevoCliente
    if (!nc || (nc.tipo !== 'PARTICULAR' && nc.tipo !== 'EMPRESA')) {
      return NextResponse.json({ error: 'Datos del cliente inválidos' }, { status: 400 })
    }

    const db = prisma as any
    const org = await db.organization.findUnique({ where: { id: payload.orgId }, select: { name: true, crmName: true } })

    try {
      const r = await db.$transaction(async (tx: any) => {
        const dest = await resolverDestinatarioCotizacion(
          tx,
          { orgId: payload.orgId, ownerId: payload.userId, org: { name: org?.name, crmName: org?.crmName } },
          { nuevoCliente: nc },
        )
        if (!dest.ok) throw new Rechazado(dest.error, dest.status)
        const contacto = dest.contactoId
          ? await tx.directorioContacto.findUnique({ where: { id: dest.contactoId }, select: { id: true, firstName: true, lastName: true, email: true } })
          : null
        return { ...dest, contacto }
      }, { timeout: 15_000 })

      return NextResponse.json({
        data: {
          empresa: { id: r.empresaId, name: r.empresaNombre },
          contacto: r.contacto,
          empresaCreada: r.empresaCreada,
          contactoCreado: r.contactoCreado,
        },
      }, { status: r.empresaCreada || r.contactoCreado ? 201 : 200 })
    } catch (err) {
      if (err instanceof Rechazado) return NextResponse.json({ error: err.message }, { status: err.status })
      throw err
    }
  } catch (error) {
    console.error('[COTIZADOR CLIENTE]', error)
    return NextResponse.json({ error: 'No se pudo cargar el cliente' }, { status: 500 })
  }
}
