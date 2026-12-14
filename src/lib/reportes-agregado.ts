import { dueDateDeDia } from '@/lib/actividad'
import { construirReporte, type ReporteDiarioData, type PersonaReporte } from '@/lib/reporte-diario'

// Agregación de las fotos diarias (ReporteDiario) para la sección Reportes.
// Los días que no tienen foto (anteriores al reporte, o sin el aviso
// activado) se reconstruyen desde los datos y se guardan marcados como
// `reconstruido` — los números "del día" son exactos; los de estado
// (pendientes, leads activos) reflejan el momento de la reconstrucción.

export const MAX_DIAS = 31
const MAX_GENERAR = 70

export function sumarDias(dayKey: string, n: number): string {
  return new Date(dueDateDeDia(dayKey).getTime() + n * 86_400_000).toISOString().slice(0, 10)
}

export function diasEntre(desde: string, hasta: string): string[] {
  const out: string[] = []
  for (let k = desde; k <= hasta; k = sumarDias(k, 1)) out.push(k)
  return out
}

/** Fotos de [desde, hasta], generando las que falten. Si se acaba el
 *  tiempo (`hastaMs`, instante límite) deja de generar y devuelve lo que
 *  tiene — la próxima consulta sigue desde ahí (lo generado ya quedó guardado). */
export async function fotosDelRango(db: any, orgId: string, dias: string[], hastaMs = Date.now() + 40_000): Promise<ReporteDiarioData[]> {
  const rows = await db.reporteDiario.findMany({
    where: { organizationId: orgId, fecha: { gte: dueDateDeDia(dias[0]), lte: dueDateDeDia(dias[dias.length - 1]) } },
    select: { fecha: true, data: true },
  })
  const por = new Map<string, ReporteDiarioData>(rows.map((r: any) => [new Date(r.fecha).toISOString().slice(0, 10), r.data]))
  const faltan = dias.filter(d => !por.has(d)).slice(0, MAX_GENERAR)
  for (let i = 0; i < faltan.length; i += 6) {
    if (Date.now() > hastaMs) break
    await Promise.all(faltan.slice(i, i + 6).map(async dia => {
      const data = await construirReporte(db, orgId, dia, { reconstruido: true })
      const fecha = dueDateDeDia(dia)
      await db.reporteDiario.upsert({
        where: { organizationId_fecha: { organizationId: orgId, fecha } },
        create: { organizationId: orgId, fecha, data },
        update: {},
      })
      por.set(dia, data)
    }))
  }
  return dias.map(d => por.get(d)).filter((x): x is ReporteDiarioData => !!x)
}

export type TotalesPeriodo = {
  clientesContactados: number
  cotizacionesRealizadas: number
  cotizacionesEnviadas: number
  ventasConcretadas: number
  tareasResueltas: number
  ticketsResueltos: number
  minutosRegistrados: number
  minutosJornada: number
  diasConFichada: number
  diasDebajoReferencia: number
}

const vacio = (): TotalesPeriodo => ({
  clientesContactados: 0, cotizacionesRealizadas: 0, cotizacionesEnviadas: 0, ventasConcretadas: 0,
  tareasResueltas: 0, ticketsResueltos: 0, minutosRegistrados: 0, minutosJornada: 0, diasConFichada: 0, diasDebajoReferencia: 0,
})

function acumular(t: TotalesPeriodo, p: PersonaReporte) {
  t.clientesContactados += p.ind.clientesContactados
  t.cotizacionesRealizadas += p.ind.cotizacionesRealizadas
  t.cotizacionesEnviadas += p.ind.cotizacionesEnviadas
  t.ventasConcretadas += p.ind.ventasConcretadas
  t.tareasResueltas += p.ind.tareasResueltas
  t.ticketsResueltos += p.ticketsResueltos
  t.minutosRegistrados += p.ind.minutosRegistrados
  if (p.asistencia && !p.asistencia.ausente) {
    t.diasConFichada++
    t.minutosJornada += p.asistencia.minutosJornada ?? 0
  }
  if (p.debajoReferencia) t.diasDebajoReferencia++
}

/** Suma un conjunto de fotos para las personas que pasan el filtro. */
export function agregar(fotos: ReporteDiarioData[], incluye: (p: PersonaReporte) => boolean) {
  const total = vacio()
  const serie: ({ fecha: string } & TotalesPeriodo)[] = []
  const personas = new Map<string, { id: string; nombre: string; areaLabel: string; rol: string; t: TotalesPeriodo; estado: PersonaReporte['ind'] | null }>()

  for (const f of fotos) {
    const dia = { fecha: f.fecha, ...vacio() }
    for (const p of f.personas) {
      if (!incluye(p)) continue
      acumular(total, p)
      acumular(dia, p)
      const e = personas.get(p.id) ?? { id: p.id, nombre: p.nombre, areaLabel: p.areaLabel, rol: p.rol, t: vacio(), estado: null }
      acumular(e.t, p)
      e.estado = p.ind // la última foto manda para los números de estado
      e.areaLabel = p.areaLabel
      personas.set(p.id, e)
    }
    serie.push(dia)
  }

  const org = fotos.reduce((a, f) => {
    a.facturasEmitidas += f.org.facturasEmitidas
    a.facturasCobradas += f.org.facturasCobradas
    a.ticketsNuevos += f.org.ticketsNuevos
    a.ticketsResueltos += f.org.ticketsResueltos
    a.legajosNuevos += f.org.legajosNuevos
    a.legajosActualizados += f.org.legajosActualizados
    for (const [c, v] of Object.entries(f.org.facturadoPorMoneda)) a.facturado[c] = Math.round(((a.facturado[c] ?? 0) + v) * 100) / 100
    for (const [c, v] of Object.entries(f.org.cobradoPorMoneda)) a.cobrado[c] = Math.round(((a.cobrado[c] ?? 0) + v) * 100) / 100
    return a
  }, {
    facturasEmitidas: 0, facturasCobradas: 0, ticketsNuevos: 0, ticketsResueltos: 0, legajosNuevos: 0, legajosActualizados: 0,
    facturado: {} as Record<string, number>, cobrado: {} as Record<string, number>,
  })

  return {
    total,
    serie,
    personas: Array.from(personas.values()).sort((a, b) => a.areaLabel.localeCompare(b.areaLabel) || a.nombre.localeCompare(b.nombre)),
    org,
    reconstruidos: fotos.filter(f => f.reconstruido).length,
  }
}
