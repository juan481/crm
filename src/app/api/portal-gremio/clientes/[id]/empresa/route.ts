import { NextResponse } from 'next/server'
import { getCurrentUser, canAccess } from '@/lib/auth'
import { roleHasModule } from '@/lib/module-access'
import { prisma } from '@/lib/db'
import { buscarEmpresaPorNombre } from '@/lib/cotizacion-destinatario'

export const dynamic = 'force-dynamic'

function splitFullName(raw: string): { firstName: string; lastName: string } {
  const parts = raw.trim().split(/\s+/)
  return { firstName: parts[0] ?? 'Contacto', lastName: parts.slice(1).join(' ') }
}

// Vincula un cliente cargado por un técnico Gremio al directorio interno de
// Empresas y clientes de la organización (reusando por nombre normalizado si
// ya existe, o creando un Prospecto nuevo con contacto y nota de trazabilidad).
export async function POST(_req: Request, { params }: { params: { id: string } }) {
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
    const cliente = await db.gremioCliente.findFirst({
      where: { id: params.id, organizationId: payload.orgId },
      include: {
        user: { select: { name: true, email: true } },
        empresa: { select: { id: true, name: true } },
      },
    })
    if (!cliente) return NextResponse.json({ error: 'Cliente de gremio no encontrado' }, { status: 404 })
    if (cliente.empresa) {
      return NextResponse.json({ data: { empresaId: cliente.empresa.id, empresaName: cliente.empresa.name, created: false } })
    }

    const matched = await buscarEmpresaPorNombre(db, payload.orgId, cliente.nombre)
    let created = false
    let empresa: { id: string; name: string }

    if (matched) {
      empresa = matched
    } else {
      const nueva = await db.empresa.create({
        data: {
          organizationId: payload.orgId,
          name: cliente.nombre,
          isCliente: false,
          esProveedor: false,
          tipoCliente: 'EMPRESA',
          estadoComercial: 'LEAD',
          city: cliente.localidad ?? null,
          cuit: cliente.cuit ?? null,
          country: 'Argentina',
        },
        select: { id: true, name: true },
      })
      empresa = nueva
      created = true
    }

    if (cliente.contacto || cliente.telefono || cliente.email) {
      const { firstName, lastName } = splitFullName(cliente.contacto || cliente.nombre)
      const yaTieneContacto = await db.directorioContacto.findFirst({
        where: { organizationId: payload.orgId, empresaId: empresa.id },
        select: { id: true },
      })
      if (!yaTieneContacto) {
        await db.directorioContacto.create({
          data: {
            organizationId: payload.orgId,
            empresaId: empresa.id,
            firstName,
            lastName,
            email: cliente.email ?? null,
            phone: cliente.telefono ?? null,
          },
        }).catch(() => {})
      }
    }

    const detalles = [
      `[Portal Gremio] Cliente trabajado por ${cliente.user?.name ?? 'Técnico Gremio'}${cliente.user?.email ? ` (${cliente.user.email})` : ''}.`,
      cliente.contacto ? `Contacto: ${cliente.contacto}.` : null,
      cliente.localidad ? `Localidad: ${cliente.localidad}.` : null,
      cliente.telefono ? `Tel: ${cliente.telefono}.` : null,
      cliente.email ? `Email: ${cliente.email}.` : null,
      cliente.notas ? `Notas: ${cliente.notas}` : null,
    ].filter(Boolean).join(' ')

    await db.empresaNota.create({
      data: {
        organizationId: payload.orgId,
        empresaId: empresa.id,
        userId: payload.userId,
        tipo: 'NOTA',
        content: detalles,
      },
    }).catch(() => {})

    await db.gremioCliente.update({
      where: { id: cliente.id },
      data: { empresaId: empresa.id },
    })

    return NextResponse.json({
      data: { empresaId: empresa.id, empresaName: empresa.name, created },
    })
  } catch (error) {
    console.error('[PORTAL GREMIO VINCULAR EMPRESA]', error)
    return NextResponse.json({ error: 'Error al vincular con Empresas' }, { status: 500 })
  }
}
