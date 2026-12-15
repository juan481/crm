import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser, canAccess } from '@/lib/auth'
import { prisma } from '@/lib/db'
import { ETAPAS_ABIERTAS, esEstadoComercial, estadoComercialEfectivo } from '@/lib/estado-comercial'
import { relinkContactos } from '@/lib/directorio-link'
import { roleHasModule } from '@/lib/module-access'
import { cotizacionScopeWhere } from '@/lib/cotizacion-access'
import { requestOrDelete } from '@/lib/deletion-requests'

export const dynamic = 'force-dynamic'

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    // GET /api/empresas (lista) ya está abierto a cualquier rol autenticado
    // (Tickets/Mi Día lo necesitan) — esta ficha puntual se había quedado
    // más restrictiva sin motivo, bloqueando a un Técnico al que un Super
    // Admin le prendió el módulo "Clientes" en Permisos (piso bajado en
    // modules.ts, caso Kevin/Abba). También acepta el módulo "Empresas" —
    // un Super Admin puede habilitar cualquiera de los dos por separado
    // (2026-10-01: alguien con sólo "Empresas" habilitado se encontraba con
    // "Sin permisos" al abrir la ficha, porque acá sólo se chequeaba "Clientes").
    if (
      !canAccess(payload.role, 'SELLER') &&
      !(await roleHasModule(payload.orgId, payload.role, 'clientes')) &&
      !(await roleHasModule(payload.orgId, payload.role, 'empresas'))
    ) {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const db = prisma as any
    const empresa = await db.empresa.findFirst({
      where: { id: params.id, organizationId: payload.orgId },
      include: {
        owner: { select: { id: true, name: true } },
        contactos: {
          orderBy: { lastName: 'asc' },
          select: {
            id: true, firstName: true, lastName: true, companyRaw: true,
            role: true, email: true, phone: true, empresaId: true,
            createdAt: true, updatedAt: true,
          },
        },
        serviciosRecurrentes: {
          orderBy: [{ estado: 'asc' }, { createdAt: 'desc' }],
          include: { tramos: { select: { id: true, desde: true, monto: true, nota: true }, orderBy: { desde: 'asc' } } },
        },
      },
    })

    if (!empresa) return NextResponse.json({ error: 'Empresa no encontrada' }, { status: 404 })

    // Ficha única (Abba, dic. 2026): todo lo relacionado de un vistazo, con
    // links a cada módulo. Sólo conteos + lo último — el detalle vive en
    // cada pantalla.
    const scope = { organizationId: payload.orgId, empresaId: params.id }
    const cotScope = await cotizacionScopeWhere(db, payload)
    const cotWhere = cotScope ? { ...scope, AND: [cotScope] } : scope
    const [dealsAbiertos, cotizaciones, ticketsAbiertos, facturasPend, tareasPend, ultimasCot] = await Promise.all([
      db.deal.findMany({ where: { ...scope, stage: { in: ETAPAS_ABIERTAS } }, select: { id: true, title: true, stage: true, amount: true, currency: true }, orderBy: { updatedAt: 'desc' }, take: 5 }),
      db.cotizacion.count({ where: cotWhere }),
      db.ticket.count({ where: { ...scope, status: { in: ['ABIERTO', 'EN_PROCESO', 'ESPERANDO'] } } }),
      db.invoice.findMany({ where: { ...scope, status: { in: ['PENDING', 'OVERDUE'] } }, select: { amount: true, currency: true } }),
      db.task.count({ where: { ...scope, status: { in: ['PENDIENTE', 'EN_CURSO'] } } }),
      db.cotizacion.findMany({ where: cotWhere, select: { id: true, ref: true, total: true, currency: true, status: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 3 }),
    ])
    const resumen = {
      dealsAbiertos,
      cotizaciones,
      ultimasCotizaciones: ultimasCot.map((c: any) => ({ ...c, createdAt: c.createdAt.toISOString() })),
      ticketsAbiertos,
      facturasPendientes: facturasPend.length,
      saldoPendiente: facturasPend.reduce((m: Record<string, number>, f: any) => { m[f.currency || 'ARS'] = (m[f.currency || 'ARS'] ?? 0) + (f.amount || 0); return m }, {}),
      tareasPendientes: tareasPend,
    }

    return NextResponse.json({
      data: {
        ...empresa,
        resumen,
        estadoEfectivo: estadoComercialEfectivo({ estadoComercial: empresa.estadoComercial, isCliente: empresa.isCliente, dealsAbiertos: dealsAbiertos.length }),
        clienteDesde: empresa.clienteDesde?.toISOString() ?? null,
        createdAt:    empresa.createdAt.toISOString(),
        updatedAt:    empresa.updatedAt.toISOString(),
        contactos:    empresa.contactos.map((c: any) => ({
          ...c,
          createdAt: c.createdAt.toISOString(),
          updatedAt: c.updatedAt.toISOString(),
        })),
        serviciosRecurrentes: (empresa.serviciosRecurrentes ?? []).map((s: any) => ({
          ...s,
          contratoInicio: s.contratoInicio?.toISOString() ?? null,
          contratoFin:    s.contratoFin?.toISOString() ?? null,
          createdAt:      s.createdAt.toISOString(),
          updatedAt:      s.updatedAt.toISOString(),
        })),
      },
    })
  } catch (error) {
    console.error('[EMPRESA GET]', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    // Mismo criterio que el GET de acá arriba (y que el POST de
    // api/empresas): sin esto, un Técnico con el módulo habilitado podía ver
    // la ficha pero no editarla ni marcarla como cliente — se quedaba
    // siempre con "Sin permisos" al guardar.
    if (
      !canAccess(payload.role, 'SELLER') &&
      !(await roleHasModule(payload.orgId, payload.role, 'clientes')) &&
      !(await roleHasModule(payload.orgId, payload.role, 'empresas'))
    ) {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const body = await req.json()
    const {
      name, activity, address, codigoPostal, city, province, country, website,
      isCliente, monthlyAmount, billingCurrency,
      tipoCliente, cuit, condicionIva, formaPagoHabitual, ownerId,
      esProveedor, cbu, alias,
    } = body

    if (!name?.trim()) return NextResponse.json({ error: 'El nombre es requerido' }, { status: 400 })

    const db = prisma as any
    const exists = await db.empresa.findFirst({ where: { id: params.id, organizationId: payload.orgId }, select: { id: true, isCliente: true } })
    if (!exists) return NextResponse.json({ error: 'Empresa no encontrada' }, { status: 404 })

    // Sólo se tocan los campos que vienen en el body — antes cualquier campo
    // ausente (ej. codigoPostal, que el form de edición nunca mandaba) se
    // pisaba con null en cada guardado, perdiendo silenciosamente datos que
    // sí estaban cargados (típicamente por la importación de Excel). Mismo
    // criterio que ya usaban isCliente/monthlyAmount más abajo, extendido al
    // resto de los campos. Para borrar un campo a propósito, se sigue
    // pudiendo mandar '' explícito.
    const updateData: Record<string, unknown> = { name: name.trim() }
    if (activity     !== undefined) updateData.activity     = activity?.trim()     || null
    if (address      !== undefined) updateData.address      = address?.trim()      || null
    if (codigoPostal !== undefined) updateData.codigoPostal = codigoPostal?.trim() || null
    if (city         !== undefined) updateData.city         = city?.trim()         || null
    if (province     !== undefined) updateData.province     = province?.trim()     || null
    if (country      !== undefined) updateData.country      = country?.trim()      || null
    if (website      !== undefined) updateData.website      = website?.trim()      || null

    // Toggle cliente status — registra fecha si se activa
    if (typeof isCliente === 'boolean') {
      updateData.isCliente    = isCliente
      updateData.clienteDesde = isCliente && !exists.isCliente ? new Date() : (isCliente ? undefined : null)
    }

    if (monthlyAmount !== undefined)  updateData.monthlyAmount  = monthlyAmount === null || monthlyAmount === '' ? null : Number(monthlyAmount)
    if (billingCurrency !== undefined) updateData.billingCurrency = billingCurrency || 'USD'

    if (tipoCliente       !== undefined) updateData.tipoCliente       = ['EMPRESA', 'CONSUMIDOR_FINAL'].includes(tipoCliente) ? tipoCliente : null
    if (cuit              !== undefined) updateData.cuit              = cuit?.trim()              || null
    if (condicionIva      !== undefined) updateData.condicionIva      = condicionIva?.trim()       || null
    if (formaPagoHabitual !== undefined) updateData.formaPagoHabitual = formaPagoHabitual?.trim()  || null
    if (typeof esProveedor === 'boolean') updateData.esProveedor      = esProveedor
    if (cbu               !== undefined) updateData.cbu               = cbu?.trim()   || null
    if (alias             !== undefined) updateData.alias             = alias?.trim() || null

    // Asignar/reasignar cartera es cosa de ADMIN+ — un SELLER no se
    // auto-asigna ni le saca clientes a otro vendedor. Re-validar que el id
    // recibido sea un usuario DE ESTA organización antes de guardarlo — ver
    // el mismo comentario en api/empresas/route.ts (POST). Sin esto, un
    // ownerId de otra organización pasado a mano por la API directa quedaría
    // guardado y su nombre se filtraría en la ficha de esta empresa.
    if (ownerId !== undefined && canAccess(payload.role, 'ADMIN')) {
      if (ownerId?.trim()) {
        const owner = await db.user.findFirst({ where: { id: ownerId.trim(), organizationId: payload.orgId }, select: { id: true } })
        updateData.ownerId = owner?.id ?? null
      } else {
        updateData.ownerId = null
      }
    }

    const empresa = await db.empresa.update({ where: { id: params.id }, data: updateData })

    // When empresa is newly marked as cliente, link any matching unlinked contacts
    if (isCliente === true && !exists.isCliente) {
      await relinkContactos(db, params.id, empresa.name, payload.orgId, empresa.website)
    }

    return NextResponse.json({
      data: {
        ...empresa,
        clienteDesde: empresa.clienteDesde?.toISOString() ?? null,
        createdAt:    empresa.createdAt.toISOString(),
        updatedAt:    empresa.updatedAt.toISOString(),
      }
    })
  } catch (error) {
    console.error('[EMPRESA PUT]', error)
    return NextResponse.json({ error: 'Error al actualizar empresa' }, { status: 500 })
  }
}

// Estado comercial (semáforo) y alerta interna — cambio puntual desde la
// ficha, sin pasar por el formulario completo de edición. Mismos permisos
// que editar la empresa. estadoComercial null = volver al automático.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (
      !canAccess(payload.role, 'SELLER') &&
      !(await roleHasModule(payload.orgId, payload.role, 'clientes')) &&
      !(await roleHasModule(payload.orgId, payload.role, 'empresas'))
    ) {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const body = await req.json().catch(() => ({}))
    const db = prisma as any
    const exists = await db.empresa.findFirst({ where: { id: params.id, organizationId: payload.orgId }, select: { id: true } })
    if (!exists) return NextResponse.json({ error: 'Empresa no encontrada' }, { status: 404 })

    const data: Record<string, unknown> = {}
    if (body.estadoComercial !== undefined) {
      if (body.estadoComercial !== null && !esEstadoComercial(body.estadoComercial)) {
        return NextResponse.json({ error: 'Estado comercial inválido' }, { status: 400 })
      }
      data.estadoComercial = body.estadoComercial
    }
    if (body.alertaInterna !== undefined) {
      const txt = typeof body.alertaInterna === 'string' ? body.alertaInterna.trim().slice(0, 1000) : ''
      data.alertaInterna = txt || null
    }
    if (Object.keys(data).length === 0) return NextResponse.json({ error: 'Nada para actualizar' }, { status: 400 })

    const empresa = await db.empresa.update({ where: { id: params.id }, data, select: { id: true, estadoComercial: true, alertaInterna: true } })
    return NextResponse.json({ data: empresa })
  } catch (error) {
    console.error('[EMPRESA PATCH]', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    // Subido de SELLER a ADMIN — alineado con el botón del frontend
    // (canManage, sólo Admin+), que es lo único que hoy llega hasta acá.
    if (!canAccess(payload.role, 'ADMIN')) return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })

    const db = prisma as any
    const exists = await db.empresa.findFirst({ where: { id: params.id, organizationId: payload.orgId }, select: { id: true, name: true } })
    if (!exists) return NextResponse.json({ error: 'Empresa no encontrada' }, { status: 404 })

    // Maker-checker (pedido de Abba, Seba 2026-10-02): un ADMIN que no es
    // Super Admin deja un pedido de baja pendiente en vez de borrar directo.
    const result = await requestOrDelete(payload, 'empresa', exists.id, exists.name)
    if (!result.deleted) return NextResponse.json({ message: result.message, pending: true })

    await db.empresa.delete({ where: { id: params.id } })
    return NextResponse.json({ message: 'Empresa eliminada' })
  } catch (error) {
    console.error('[EMPRESA DELETE]', error)
    return NextResponse.json({ error: 'Error al eliminar empresa' }, { status: 500 })
  }
}
