import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser, canAccess } from '@/lib/auth'
import { roleHasModule } from '@/lib/module-access'
import { prisma } from '@/lib/db'
import { isOrgEmailConfigured } from '@/lib/email'
import { computeQuoteTotals, sanitizeIvaPct } from '@/lib/quote-totals'
import type { QuoteItem } from '@/types'
import { resolverDestinatarioCotizacion, type NuevoClienteInput } from '@/lib/cotizacion-destinatario'
import { AUTO_DEAL_NOTE_PREFIX } from '@/lib/cotizacion-pipeline'

class DestinatarioRechazado extends Error {
  constructor(message: string, public status: number) { super(message) }
}

// This endpoint ONLY saves the cotizacion to DB and creates the EmpresaNota.
// Email sending (with PDF attachment) is handled separately by /api/cotizador/enviar-mail.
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

    const body = await req.json()
    const { items, recipientEmail, recipientName, notes, discount = 0, currency, empresaId, contactoId, nuevoCliente, crearOportunidad, validityDays, dealId, priceMode, ivaDiscriminado, medioPago, sellerId } = body as {
      items: QuoteItem[]
      empresaId?: string | null
      // Contacto del directorio elegido como destinatario — si es un
      // particular sin empresa, se le crea la de consumidor final.
      contactoId?: string | null
      // Alta de cliente desde el cotizador (se crea en la misma transacción).
      nuevoCliente?: NuevoClienteInput | null
      // false = no crear oportunidad en Pipeline (default: se crea sola).
      crearOportunidad?: boolean
      dealId?: string | null
      recipientEmail: string
      recipientName: string
      notes?: string
      discount?: number
      currency: string
      validityDays?: number
      priceMode?: string
      ivaDiscriminado?: boolean
      // 'TARJETA' | 'EFECTIVO' — el % real (recargoTarjetaPct/
      // descuentoEfectivoPct) se resuelve server-side desde Organization,
      // nunca se confía un número que venga del cliente (mismo criterio que
      // el total). Cualquier otro valor cae a 'TARJETA' (sin ajuste si la
      // organización no configuró nada, ver abajo).
      medioPago?: string
      // "¿Quién vendió esto?" — pedido de Abba (Seba, 2026-10-02): un
      // gerente de ventas carga él mismo una venta que cerró otra persona
      // (se le pasó registrarla) y la cotización/oportunidad tienen que
      // quedar a nombre del vendedor real, no de quien la tipea. Sólo
      // Admin+ puede usar esto — mismo piso que ya exige /api/deals para
      // reasignar ownerId.
      sellerId?: string | null
    }

    let cotizacionUserId = payload.userId
    if (sellerId && sellerId !== payload.userId) {
      if (!canAccess(payload.role, 'ADMIN')) {
        return NextResponse.json({ error: 'Sólo un admin puede cargar una venta a nombre de otra persona' }, { status: 403 })
      }
      const seller = await prisma.user.findFirst({ where: { id: sellerId, organizationId: payload.orgId }, select: { id: true } })
      if (!seller) return NextResponse.json({ error: 'Vendedor no encontrado en esta organización' }, { status: 400 })
      cotizacionUserId = seller.id
    }
    // 'PUBLICO' | 'GREMIO' — qué lista de precios se aplicó (Módulo 2). Los
    // QuoteItem.price ya vienen resueltos desde el cliente; esto sólo queda
    // para trazabilidad/auditoría. Cualquier valor no reconocido cae a
    // 'PUBLICO' (mismo default que el schema).
    const priceModeFinal = priceMode === 'GREMIO' ? 'GREMIO' : 'PUBLICO'

    if (!items?.length)  return NextResponse.json({ error: 'Sin servicios seleccionados' }, { status: 400 })
    if (!recipientName?.trim()) return NextResponse.json({ error: 'Nombre destinatario requerido' }, { status: 400 })
    // Mail opcional — un cliente real puede no tener (pedido de Abba). Sin
    // mail, la cotización se manda igual por WhatsApp; "Enviar por mail"
    // queda deshabilitado del lado del cliente cuando no hay a quién.

    const db = prisma as any
    const discriminarIva = ivaDiscriminado === true

    // La alícuota de IVA NO se confía del cliente: para los productos de
    // catálogo se relee de la DB. Servicios / ítems manuales usan la que
    // vino (saneada) o el default 21.
    const productIds = items.filter(i => i.type === 'PRODUCT' && i.productId).map(i => i.productId!) as string[]
    const productIva = new Map<string, number>()
    if (productIds.length) {
      const prods = await db.product.findMany({
        where: { id: { in: productIds }, organizationId: payload.orgId },
        select: { id: true, ivaPct: true },
      })
      for (const p of prods) productIva.set(p.id, sanitizeIvaPct(p.ivaPct))
    }
    const itemsResolved: QuoteItem[] = items.map(i => ({
      ...i,
      ivaPct: i.type === 'PRODUCT' && i.productId && productIva.has(i.productId)
        ? productIva.get(i.productId)!
        : sanitizeIvaPct(i.ivaPct),
    }))

    // El descuento se sanea acá (el % de medio de pago se resuelve más abajo,
    // una vez que tenemos los datos de la organización).
    const discountPct  = Math.max(0, Math.min(100, Number(discount) || 0))

    // Si viene de una oportunidad de Pipeline, validar que exista en esta org
    // (y, para SELLER, que sea suya) antes de vincularla estructuralmente.
    let linkedDealId: string | null = null
    if (dealId) {
      const deal = await db.deal.findFirst({
        where: {
          id: dealId,
          organizationId: payload.orgId,
          ...(payload.role === 'SELLER' && { ownerId: payload.userId }),
        },
        select: { id: true },
      })
      if (deal) linkedDealId = deal.id
    }

    const [org, agent] = await Promise.all([
      prisma.organization.findUnique({
        where:  { id: payload.orgId },
        select: {
          name: true, crmName: true, primaryColor: true, logoUrl: true, quoteValidityDays: true,
          recargoTarjetaPct: true, descuentoEfectivoPct: true,
          smtpHost: true, smtpPort: true, smtpUser: true, smtpPass: true, smtpFrom: true,
          smtpProvider: true, sesRegion: true, sesAccessKeyId: true, sesSecretKey: true, sesFrom: true, sesConfigSet: true,
        },
      }),
      // El nombre del vendedor real (cotizacionUserId), no el de quien la
      // tipea — así el PDF/mail que recibe el cliente dice "Leonel" aunque
      // Seba sea quien la cargó.
      prisma.user.findUnique({
        where:  { id: cotizacionUserId },
        select: { name: true },
      }),
    ])

    const orgName      = org?.name || org?.crmName || 'CRM Pro'
    const primaryColor = org?.primaryColor || '#6366f1'
    const agentName    = agent?.name || 'El equipo'

    // Medio de pago — el % real SIEMPRE se resuelve server-side desde
    // Organization (nunca un número que venga del cliente), igual criterio
    // que la alícuota de IVA de arriba. 'EFECTIVO' → descuento (negativo);
    // cualquier otro valor ('TARJETA' o ausente) → recargo. Si la
    // organización no configuró nada (0/0, el default para cualquier
    // tenant que no pidió esto), el resultado es idéntico a no tener la
    // función — ver comentario en Organization.recargoTarjetaPct.
    const medioPagoFinal = medioPago === 'EFECTIVO' ? 'EFECTIVO' : 'TARJETA'
    const medioPagoPct   = medioPagoFinal === 'EFECTIVO' ? -(org?.descuentoEfectivoPct ?? 0) : (org?.recargoTarjetaPct ?? 0)

    // El total nunca se confía del cliente — se recalcula server-side a
    // partir de los ítems (que quedan guardados tal cual) + el descuento +
    // el medio de pago.
    const totals     = computeQuoteTotals(itemsResolved, discountPct, discriminarIva, medioPagoPct)
    const total       = totals.neto        // neto sin descuento sin IVA (mismo significado histórico)
    const finalTotal  = totals.total       // con IVA si se discrimina; si no, neto − descuento
    // Sufijo random además del timestamp — dos requests en el mismo
    // milisegundo (dos sellers a la vez, o un retry) no deben colisionar.
    const quoteRef     = `PRESUP-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
    const validityDaysFinal = Math.max(1, Math.min(365, Number(validityDays) || org?.quoteValidityDays || 30))

    // Cotización + cliente + oportunidad en UNA transacción (pedido de Abba,
    // dic. 2026 — prioridad crítica). Antes: la empresa era opcional (27 de
    // 102 cotizaciones huérfanas) y la oportunidad la creaba el navegador
    // con 3 pedidos sueltos después de guardar — si uno fallaba quedaba un
    // deal sin cotización o una cotización sin deal. Ahora, si algo falla,
    // no queda nada a medias.
    const serviceNames = items.map(i => i.name).join(', ')
    const totalStr = new Intl.NumberFormat('es-AR', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(finalTotal)
      + (discriminarIva ? ' (IVA incl.)' : '')

    let resultado: { cotizacionId: string; empresaId: string; empresaNombre: string; contactoId: string | null; empresaCreada: boolean; autoDealId: string | null }
    try {
      resultado = await db.$transaction(async (tx: any) => {
        const dest = await resolverDestinatarioCotizacion(
          tx,
          { orgId: payload.orgId, ownerId: cotizacionUserId, org: { name: org?.name, crmName: org?.crmName } },
          { empresaId, contactoId, nuevoCliente, recipientEmail, recipientName },
        )
        // Abortar la transacción: deshace cualquier empresa/contacto que el
        // resolver haya llegado a crear o vincular antes de rechazar.
        if (!dest.ok) throw new DestinatarioRechazado(dest.error, dest.status)

        const cotizacion = await tx.cotizacion.create({
          data: {
            ref:            quoteRef,
            organizationId: payload.orgId,
            userId:         cotizacionUserId,
            empresaId:      dest.empresaId,
            dealId:         linkedDealId,
            recipientEmail: recipientEmail ?? '',
            recipientName:  recipientName || 'Cliente',
            items:          itemsResolved as any,
            total,
            discount:       discountPct,
            finalTotal,
            currency,
            notes:          notes || null,
            validityDays:   validityDaysFinal,
            status:         'GUARDADA',
            priceMode:      priceModeFinal,
            ivaDiscriminado: discriminarIva,
            medioPago:      medioPagoFinal,
            medioPagoPct,
          },
          select: { id: true },
        })

        // La oportunidad de origen que no tenía cliente queda con el mismo.
        if (linkedDealId) {
          await tx.deal.updateMany({ where: { id: linkedDealId, organizationId: payload.orgId, empresaId: null }, data: { empresaId: dest.empresaId } })
          if (dest.contactoId) await tx.deal.updateMany({ where: { id: linkedDealId, organizationId: payload.orgId, contactoId: null }, data: { contactoId: dest.contactoId } })
        }

        // Auto-alta en Pipeline (antes la hacía el navegador, ver arriba).
        let autoDealId: string | null = null
        if (!linkedDealId && crearOportunidad !== false) {
          const deal = await tx.deal.create({
            data: {
              title:          `${dest.empresaNombre} — ${quoteRef}`,
              amount:         finalTotal,
              currency,
              probability:    50,
              stage:          'PROPUESTA',
              notes:          `${AUTO_DEAL_NOTE_PREFIX} ${quoteRef}`,
              empresaId:      dest.empresaId,
              contactoId:     dest.contactoId,
              ownerId:        cotizacionUserId,
              organizationId: payload.orgId,
            },
            select: { id: true },
          })
          await tx.cotizacion.update({ where: { id: cotizacion.id }, data: { dealId: deal.id } })
          autoDealId = deal.id
        }

        await tx.empresaNota.create({
          data: {
            empresaId:      dest.empresaId,
            organizationId: payload.orgId,
            userId:         payload.userId,
            tipo:           'ENVIO_COTIZACION',
            content:        `Cotización ${quoteRef} generada por ${agentName} para ${recipientName || recipientEmail}. Total: ${totalStr}. Servicios: ${serviceNames}.`,
          },
        })

        return {
          cotizacionId: cotizacion.id, empresaId: dest.empresaId, empresaNombre: dest.empresaNombre,
          contactoId: dest.contactoId, empresaCreada: dest.empresaCreada, autoDealId,
        }
      }, { timeout: 15_000 })
    } catch (err) {
      if (err instanceof DestinatarioRechazado) return NextResponse.json({ error: err.message }, { status: err.status })
      throw err
    }

    return NextResponse.json({
      cotizacionId: resultado.cotizacionId,
      dealId:       linkedDealId,
      autoDealId:   resultado.autoDealId,
      empresaId:    resultado.empresaId,
      empresaNombre: resultado.empresaNombre,
      contactoId:   resultado.contactoId,
      empresaCreada: resultado.empresaCreada,
      ref:          quoteRef,
      orgName,
      primaryColor,
      logoUrl:      org?.logoUrl ?? null,
      agentName,
      discount:     discountPct,
      finalTotal,
      ivaDiscriminado: discriminarIva,
      medioPago:    medioPagoFinal,
      medioPagoPct,
      totals,
      items: itemsResolved,
      validityDays: validityDaysFinal,
      smtpConfigured: isOrgEmailConfigured(org),
    })
  } catch (error) {
    console.error('[COTIZADOR SAVE]', error)
    return NextResponse.json({ error: 'Error al guardar el presupuesto' }, { status: 500 })
  }
}
