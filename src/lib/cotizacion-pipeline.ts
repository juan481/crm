import { argentinaDayKey, fmtDateOnly } from '@/lib/timezone'

// Vínculo Cotización ↔ oportunidad de Pipeline.
//
// Pedido de Abba (dic. 2026, prioridad crítica): una cotización borrada
// seguía inflando el Pipeline — la oportunidad que se había creado sola al
// cotizar quedaba viva con el monto de una cotización que ya no existía
// (a dic. 2026: 4 oportunidades abiertas, USD 3.175,94 de proyección falsa).

// Texto con el que el cotizador marca la oportunidad que creó solo. Es el
// mismo que ya usaban las 62 oportunidades existentes, así las viejas
// también se reconocen.
export const AUTO_DEAL_NOTE_PREFIX = 'Generado automáticamente desde cotización'

const ESTADOS_CERRADOS = ['GANADO', 'PERDIDO']

/** Borra una oportunidad sin perder lo hablado: las DealNota se copian a la
 *  ficha de la empresa (o del contacto si no tenía empresa) — mismo criterio
 *  que DELETE /api/deals/[id] (Seba, 26/10). Recibe un cliente de
 *  transacción o el prisma común. */
export async function borrarDealConservandoNotas(db: any, dealId: string, orgId: string): Promise<boolean> {
  const deal = await db.deal.findFirst({
    where: { id: dealId, organizationId: orgId },
    select: {
      id: true, title: true, empresaId: true, contactoId: true,
      notas: { select: { tipo: true, content: true, estimatedMinutes: true, metadata: true, createdAt: true, userId: true } },
    },
  })
  if (!deal) return false

  const marca = `[De la oportunidad «${deal.title}», borrada el ${fmtDateOnly(argentinaDayKey())}]\n`
  const copia = (n: any) => ({
    organizationId: orgId, userId: n.userId, tipo: n.tipo, content: marca + n.content,
    estimatedMinutes: n.estimatedMinutes, metadata: n.metadata, createdAt: n.createdAt,
  })
  if (deal.notas.length > 0 && deal.empresaId) {
    await db.empresaNota.createMany({ data: deal.notas.map((n: any) => ({ ...copia(n), empresaId: deal.empresaId })) })
  } else if (deal.notas.length > 0 && deal.contactoId) {
    await db.directorioContactoNota.createMany({ data: deal.notas.map((n: any) => ({ ...copia(n), contactoId: deal.contactoId })) })
  }
  await db.deal.delete({ where: { id: deal.id } })
  return true
}

export type EfectoEnPipeline =
  | { tipo: 'ninguno' }
  | { tipo: 'deal_borrado'; dealId: string }
  | { tipo: 'monto_actualizado'; dealId: string; ref: string }
  | { tipo: 'deal_sin_cotizaciones'; dealId: string }

/**
 * Llamar ANTES de borrar la cotización (dentro de la misma transacción).
 * Deja el Pipeline reflejando sólo operaciones reales:
 *  - oportunidad creada sola por esta cotización, abierta y sin otras
 *    cotizaciones → se borra (conservando lo hablado)
 *  - oportunidad con otras cotizaciones cuyo monto venía de ésta → toma el
 *    total de la cotización más reciente que queda
 *  - oportunidad cargada a mano o ya cerrada → no se toca (se avisa)
 */
export async function ajustarPipelineAlBorrarCotizacion(
  db: any,
  cot: { id: string; ref: string; dealId: string | null; finalTotal: number; currency: string },
  orgId: string,
): Promise<EfectoEnPipeline> {
  if (!cot.dealId) return { tipo: 'ninguno' }
  const deal = await db.deal.findFirst({
    where: { id: cot.dealId, organizationId: orgId },
    select: { id: true, stage: true, notes: true, amount: true, currency: true },
  })
  if (!deal) return { tipo: 'ninguno' }

  const otras = await db.cotizacion.findMany({
    where: { organizationId: orgId, dealId: deal.id, id: { not: cot.id } },
    orderBy: { createdAt: 'desc' },
    select: { ref: true, finalTotal: true, currency: true },
    take: 1,
  })
  const abierta = !ESTADOS_CERRADOS.includes(deal.stage)

  if (otras.length === 0) {
    const creadaPorEsta = typeof deal.notes === 'string' && deal.notes.trim() === `${AUTO_DEAL_NOTE_PREFIX} ${cot.ref}`
    if (abierta && creadaPorEsta) {
      await borrarDealConservandoNotas(db, deal.id, orgId)
      return { tipo: 'deal_borrado', dealId: deal.id }
    }
    return { tipo: 'deal_sin_cotizaciones', dealId: deal.id }
  }

  // El monto de la oportunidad venía de la cotización que se borra → pasa a
  // la más reciente que queda. Si alguien lo cargó a mano, no se pisa.
  const montoVeniaDeEsta = Math.abs(deal.amount - cot.finalTotal) < 0.01 && deal.currency === cot.currency
  if (abierta && montoVeniaDeEsta) {
    await db.deal.update({ where: { id: deal.id }, data: { amount: otras[0].finalTotal, currency: otras[0].currency } })
    return { tipo: 'monto_actualizado', dealId: deal.id, ref: otras[0].ref }
  }
  return { tipo: 'ninguno' }
}
