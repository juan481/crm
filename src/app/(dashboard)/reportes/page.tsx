'use client'

// Reportes de productividad (pedido de Abba, dic. 2026): histórico del
// reporte diario de las 09:00 con filtros por persona, sector y fechas, y
// comparación contra el período anterior. Cada uno ve sólo a quien tiene a
// cargo; la dirección ve toda la organización.

import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { BarChart3, AlertTriangle, ArrowUpRight, ArrowDownRight, Minus, Info, Settings2 } from 'lucide-react'
import { argentinaDayKey } from '@/lib/timezone'

type Totales = {
  clientesContactados: number; cotizacionesRealizadas: number; cotizacionesEnviadas: number; ventasConcretadas: number
  tareasResueltas: number; ticketsResueltos: number; minutosRegistrados: number; minutosJornada: number
  diasConFichada: number; diasDebajoReferencia: number
}
type OrgTot = {
  facturasEmitidas: number; facturasCobradas: number; ticketsNuevos: number; ticketsResueltos: number
  legajosNuevos: number; legajosActualizados: number; facturado: Record<string, number>; cobrado: Record<string, number>
}
type Respuesta = {
  desde: string; hasta: string; dias: number
  personasDisponibles: { id: string; name: string; area: string | null; role: string }[]
  areas: readonly { id: string; label: string }[]
  umbralMinutos: number | null
  puedeConfigurar: boolean
  verOrg: boolean
  actual: {
    total: Totales
    serie: ({ fecha: string } & Totales)[]
    personas: { id: string; nombre: string; areaLabel: string; rol: string; t: Totales; estado: { tareasVencidas: number; actividadesPendientes: number; leadsActivos: number; enNegociacion: number } | null }[]
    org: OrgTot | null
    reconstruidos: number
  }
  anterior: { desde: string; hasta: string; total: Totales; org: OrgTot | null } | null
  incompleto?: boolean
  derivaciones: {
    total: number
    porArea: { area: string; label: string; enviadas: number; recibidas: number; resueltas: number; promedioHorasResolucion: number | null }[]
  } | null
}

const addDays = (k: string, n: number) => new Date(new Date(`${k}T00:00:00.000Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10)
const fmtFecha = (k: string) => new Date(`${k}T00:00:00.000Z`).toLocaleDateString('es-AR', { day: 'numeric', month: 'short', timeZone: 'UTC' })

function horas(min: number) {
  if (!min) return '0 h'
  const h = Math.floor(min / 60), m = Math.round(min % 60)
  return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`
}
function plata(m: Record<string, number>) {
  const p = Object.entries(m).map(([c, v]) => `${c === 'USD' ? 'US$' : '$'} ${v.toLocaleString('es-AR', { maximumFractionDigits: 0 })}`)
  return p.length ? p.join(' + ') : '$ 0'
}

function Delta({ actual, previo }: { actual: number; previo: number | undefined }) {
  if (previo === undefined) return null
  const diff = actual - previo
  if (diff === 0) return <span className="inline-flex items-center gap-0.5 text-xs text-[var(--color-text-muted)]"><Minus size={12} aria-hidden />igual</span>
  const sube = diff > 0
  const pct = previo ? Math.round((diff / previo) * 100) : null
  return (
    <span className="inline-flex items-center gap-0.5 text-xs font-semibold" style={{ color: sube ? '#15803d' : '#b91c1c' }}>
      {sube ? <ArrowUpRight size={12} aria-hidden /> : <ArrowDownRight size={12} aria-hidden />}
      {sube ? '+' : ''}{diff}{pct !== null ? ` (${sube ? '+' : ''}${pct}%)` : ''}
      <span className="sr-only"> respecto del período anterior</span>
    </span>
  )
}

const PRESETS = [
  { id: '7', label: 'Últimos 7 días', dias: 7 },
  { id: '14', label: 'Últimos 14 días', dias: 14 },
  { id: '30', label: 'Últimos 30 días', dias: 30 },
]

export default function ReportesPage() {
  const ayer = addDays(argentinaDayKey(), -1)
  const [desde, setDesde] = useState(addDays(ayer, -6))
  const [hasta, setHasta] = useState(ayer)
  const [userId, setUserId] = useState('')
  const [area, setArea] = useState('')
  const [comparar, setComparar] = useState(true)
  const [editUmbral, setEditUmbral] = useState(false)
  const [umbralHoras, setUmbralHoras] = useState('')
  const qc = useQueryClient()

  const { data, isLoading, isError, error } = useQuery<Respuesta>({
    queryKey: ['reportes', desde, hasta, userId, area, comparar],
    queryFn: async () => {
      const qs = new URLSearchParams({ desde, hasta, ...(userId ? { userId } : {}), ...(area ? { area } : {}), ...(comparar ? { comparar: '1' } : {}) })
      const r = await fetch(`/api/reportes?${qs}`)
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'No se pudo cargar el reporte')
      return j
    },
    placeholderData: (prev) => prev,
    staleTime: 60_000,
  })

  const guardarUmbral = useMutation({
    mutationFn: async (umbralMinutos: number | null) => {
      const r = await fetch('/api/reportes/config', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ umbralMinutos }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'No se pudo guardar')
      return j
    },
    onSuccess: () => { setEditUmbral(false); qc.invalidateQueries({ queryKey: ['reportes'] }) },
  })

  const t = data?.actual.total
  const p = data?.anterior?.total
  const KPIS: { key: keyof Totales; label: string; fmt?: (n: number) => string; ayuda?: string }[] = [
    { key: 'clientesContactados', label: 'Clientes contactados' },
    { key: 'cotizacionesRealizadas', label: 'Cotizaciones realizadas' },
    { key: 'cotizacionesEnviadas', label: 'Cotizaciones enviadas' },
    { key: 'ventasConcretadas', label: 'Ventas concretadas' },
    { key: 'tareasResueltas', label: 'Tareas resueltas' },
    { key: 'ticketsResueltos', label: 'Tickets resueltos' },
    { key: 'minutosRegistrados', label: 'Tiempo registrado en el CRM', fmt: horas, ayuda: 'Lo que cada persona cargó en notas (llamadas, reuniones, etc.).' },
    { key: 'minutosJornada', label: 'Jornada (asistencia)', fmt: horas, ayuda: 'Suma de entrada → salida fichadas.' },
  ]

  const sel = 'text-sm rounded-lg px-3 py-2 bg-[var(--color-surface)] border border-[var(--color-border-strong)] text-[var(--color-text)]'

  return (
    <div className="space-y-6 pb-8">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-[var(--color-text)] flex items-center gap-2"><BarChart3 size={22} aria-hidden /> Reportes</h1>
          <p className="text-sm text-[var(--color-text-muted)] mt-0.5">
            Productividad por persona y sector. {data?.verOrg ? 'Ves toda la organización.' : 'Ves tu actividad y la de quienes tenés a cargo.'}
          </p>
        </div>
      </div>

      {/* Filtros */}
      <section aria-label="Filtros" className="surface rounded-2xl p-4 flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="rep-desde" className="text-xs font-medium text-[var(--color-text-muted)]">Desde</label>
          <input id="rep-desde" type="date" value={desde} max={hasta} onChange={e => e.target.value && setDesde(e.target.value)} className={sel} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="rep-hasta" className="text-xs font-medium text-[var(--color-text-muted)]">Hasta</label>
          <input id="rep-hasta" type="date" value={hasta} min={desde} max={ayer} onChange={e => e.target.value && setHasta(e.target.value)} className={sel} />
        </div>
        <div className="flex gap-1.5 flex-wrap">
          {PRESETS.map(pr => (
            <button key={pr.id} type="button" onClick={() => { setHasta(ayer); setDesde(addDays(ayer, -(pr.dias - 1))) }}
              className="text-sm px-3 py-2 rounded-lg border border-[var(--color-border-strong)] text-[var(--color-text)] hover:bg-[var(--color-surface-2,rgba(0,0,0,0.04))]">
              {pr.label}
            </button>
          ))}
        </div>
        {(data?.personasDisponibles.length ?? 0) > 1 && (
          <div className="flex flex-col gap-1">
            <label htmlFor="rep-persona" className="text-xs font-medium text-[var(--color-text-muted)]">Persona</label>
            <select id="rep-persona" value={userId} onChange={e => setUserId(e.target.value)} className={sel}>
              <option value="">Todas</option>
              {data!.personasDisponibles.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </div>
        )}
        <div className="flex flex-col gap-1">
          <label htmlFor="rep-area" className="text-xs font-medium text-[var(--color-text-muted)]">Sector</label>
          <select id="rep-area" value={area} onChange={e => setArea(e.target.value)} className={sel}>
            <option value="">Todos</option>
            {(data?.areas ?? []).map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
        </div>
        <label className="flex items-center gap-2 text-sm text-[var(--color-text)] py-2">
          <input type="checkbox" checked={comparar} onChange={e => setComparar(e.target.checked)} className="w-4 h-4" />
          Comparar con el período anterior
        </label>
      </section>

      {isError && (
        <div role="alert" className="flex items-center gap-2 p-3 rounded-xl text-sm" style={{ background: 'rgba(239,68,68,0.1)', color: '#b91c1c' }}>
          <AlertTriangle size={16} aria-hidden /> {(error as Error)?.message}
        </div>
      )}

      {data?.incompleto && (
        <div role="status" className="flex items-center gap-2 p-3 rounded-xl text-sm" style={{ background: 'rgba(245,158,11,0.12)', color: '#92400e' }}>
          <Info size={16} aria-hidden /> Todavía se están armando algunos días del histórico. Volvé a cargar en unos segundos para ver el período completo.
          <button type="button" onClick={() => qc.invalidateQueries({ queryKey: ['reportes'] })} className="ml-auto underline font-medium">Recargar</button>
        </div>
      )}

      {data && (
        <p className="text-sm text-[var(--color-text-muted)]">
          {fmtFecha(data.desde)} al {fmtFecha(data.hasta)} ({data.dias} {data.dias === 1 ? 'día' : 'días'})
          {data.anterior && <> · comparado con {fmtFecha(data.anterior.desde)} al {fmtFecha(data.anterior.hasta)}</>}
        </p>
      )}

      {/* Totales */}
      <section aria-label="Totales del período" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
        {isLoading && !t
          ? Array.from({ length: 8 }).map((_, i) => <div key={i} className="surface rounded-2xl h-[92px] animate-pulse" />)
          : t && KPIS.map(k => (
            <div key={k.key} className="surface rounded-2xl p-4">
              <div className="text-sm font-medium text-[var(--color-text-muted)]" title={k.ayuda}>{k.label}</div>
              <div className="text-2xl font-bold text-[var(--color-text)] mt-1">{k.fmt ? k.fmt(t[k.key]) : t[k.key]}</div>
              {p && (k.fmt
                ? <span className="text-xs text-[var(--color-text-muted)]">antes: {k.fmt(p[k.key])}</span>
                : <Delta actual={t[k.key]} previo={p[k.key]} />)}
            </div>
          ))}
      </section>

      {/* Por persona */}
      {data && data.actual.personas.length > 0 && (
        <section aria-label="Detalle por persona" className="surface rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--color-border)] flex items-center justify-between gap-2 flex-wrap">
            <h2 className="text-base font-semibold text-[var(--color-text)]">Por persona</h2>
            <div className="text-sm text-[var(--color-text-muted)] flex items-center gap-2 flex-wrap">
              <Info size={14} aria-hidden />
              {data.umbralMinutos != null
                ? <>Referencia orientativa: {horas(data.umbralMinutos)} registradas por día trabajado (no es una regla de incumplimiento).</>
                : <>Sin referencia de tiempo configurada.</>}
              {data.puedeConfigurar && !editUmbral && (
                <button type="button" onClick={() => { setUmbralHoras(data.umbralMinutos != null ? String(data.umbralMinutos / 60) : ''); setEditUmbral(true) }}
                  className="inline-flex items-center gap-1 text-sm font-medium text-[var(--color-primary)] underline underline-offset-2">
                  <Settings2 size={14} aria-hidden /> {data.umbralMinutos != null ? 'Cambiar' : 'Definir'}
                </button>
              )}
            </div>
          </div>
          {editUmbral && (
            <form className="px-4 py-3 border-b border-[var(--color-border)] flex items-end gap-2 flex-wrap"
              onSubmit={e => { e.preventDefault(); const h = parseFloat(umbralHoras.replace(',', '.')); guardarUmbral.mutate(umbralHoras.trim() === '' ? null : Math.round(h * 60)) }}>
              <div className="flex flex-col gap-1">
                <label htmlFor="rep-umbral" className="text-xs font-medium text-[var(--color-text-muted)]">Horas registradas por día (vacío = sin referencia)</label>
                <input id="rep-umbral" inputMode="decimal" value={umbralHoras} onChange={e => setUmbralHoras(e.target.value)} placeholder="Ej.: 4" className={sel + ' w-32'} />
              </div>
              <button type="submit" disabled={guardarUmbral.isPending} className="text-sm px-3 py-2 rounded-lg text-white font-medium" style={{ background: 'var(--color-primary)' }}>Guardar</button>
              <button type="button" onClick={() => setEditUmbral(false)} className="text-sm px-3 py-2 rounded-lg border border-[var(--color-border-strong)] text-[var(--color-text)]">Cancelar</button>
              {guardarUmbral.isError && <span role="alert" className="text-sm" style={{ color: '#b91c1c' }}>{(guardarUmbral.error as Error).message}</span>}
            </form>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[var(--color-text-muted)]">
                  <th scope="col" className="px-4 py-2 font-medium">Persona</th>
                  <th scope="col" className="px-3 py-2 font-medium">Sector</th>
                  <th scope="col" className="px-3 py-2 font-medium text-right">Días fichados</th>
                  <th scope="col" className="px-3 py-2 font-medium text-right">Jornada</th>
                  <th scope="col" className="px-3 py-2 font-medium text-right">Registrado CRM</th>
                  <th scope="col" className="px-3 py-2 font-medium text-right">Contactados</th>
                  <th scope="col" className="px-3 py-2 font-medium text-right">Cotizaciones</th>
                  <th scope="col" className="px-3 py-2 font-medium text-right">Ventas</th>
                  <th scope="col" className="px-3 py-2 font-medium text-right">Resueltas</th>
                  <th scope="col" className="px-3 py-2 font-medium text-right">Vencidas hoy</th>
                </tr>
              </thead>
              <tbody>
                {data.actual.personas.map(pp => (
                  <tr key={pp.id} className="border-t border-[var(--color-border)]">
                    <td className="px-4 py-2 font-medium text-[var(--color-text)]">
                      <button type="button" onClick={() => setUserId(pp.id)} className="hover:underline text-left">{pp.nombre}</button>
                    </td>
                    <td className="px-3 py-2 text-[var(--color-text-muted)]">{pp.areaLabel}</td>
                    <td className="px-3 py-2 text-right">{pp.t.diasConFichada}</td>
                    <td className="px-3 py-2 text-right">{horas(pp.t.minutosJornada)}</td>
                    <td className="px-3 py-2 text-right">
                      {horas(pp.t.minutosRegistrados)}
                      {pp.t.diasDebajoReferencia > 0 && (
                        <span className="block text-xs text-[var(--color-text-muted)]">{pp.t.diasDebajoReferencia} {pp.t.diasDebajoReferencia === 1 ? 'día' : 'días'} debajo de la referencia</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">{pp.t.clientesContactados}</td>
                    <td className="px-3 py-2 text-right">{pp.t.cotizacionesRealizadas}</td>
                    <td className="px-3 py-2 text-right">{pp.t.ventasConcretadas}</td>
                    <td className="px-3 py-2 text-right">{pp.t.tareasResueltas}</td>
                    <td className="px-3 py-2 text-right" style={pp.estado?.tareasVencidas ? { color: '#b91c1c', fontWeight: 700 } : undefined}>{pp.estado?.tareasVencidas ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Día por día */}
      {data && data.actual.serie.length > 1 && (
        <section aria-label="Día por día" className="surface rounded-2xl overflow-hidden">
          <h2 className="px-4 py-3 border-b border-[var(--color-border)] text-base font-semibold text-[var(--color-text)]">Día por día</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[var(--color-text-muted)]">
                  <th scope="col" className="px-4 py-2 font-medium">Día</th>
                  <th scope="col" className="px-3 py-2 font-medium text-right">Fichados</th>
                  <th scope="col" className="px-3 py-2 font-medium text-right">Registrado CRM</th>
                  <th scope="col" className="px-3 py-2 font-medium text-right">Contactados</th>
                  <th scope="col" className="px-3 py-2 font-medium text-right">Cotizaciones</th>
                  <th scope="col" className="px-3 py-2 font-medium text-right">Ventas</th>
                  <th scope="col" className="px-3 py-2 font-medium text-right">Resueltas</th>
                </tr>
              </thead>
              <tbody>
                {data.actual.serie.map(d => (
                  <tr key={d.fecha} className="border-t border-[var(--color-border)]">
                    <td className="px-4 py-2 text-[var(--color-text)]">{new Date(`${d.fecha}T00:00:00.000Z`).toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })}</td>
                    <td className="px-3 py-2 text-right">{d.diasConFichada}</td>
                    <td className="px-3 py-2 text-right">{horas(d.minutosRegistrados)}</td>
                    <td className="px-3 py-2 text-right">{d.clientesContactados}</td>
                    <td className="px-3 py-2 text-right">{d.cotizacionesRealizadas}</td>
                    <td className="px-3 py-2 text-right">{d.ventasConcretadas}</td>
                    <td className="px-3 py-2 text-right">{d.tareasResueltas}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* General (sólo dirección) */}
      {data?.actual.org && (
        <section aria-label="General de la empresa" className="surface rounded-2xl p-4">
          <h2 className="text-base font-semibold text-[var(--color-text)] mb-3">General de la empresa</h2>
          <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-sm">
            <div><dt className="text-[var(--color-text-muted)]">Facturas emitidas</dt><dd className="font-semibold text-[var(--color-text)]">{data.actual.org.facturasEmitidas} · {plata(data.actual.org.facturado)} <Delta actual={data.actual.org.facturasEmitidas} previo={data.anterior?.org?.facturasEmitidas} /></dd></div>
            <div><dt className="text-[var(--color-text-muted)]">Facturas cobradas</dt><dd className="font-semibold text-[var(--color-text)]">{data.actual.org.facturasCobradas} · {plata(data.actual.org.cobrado)} <Delta actual={data.actual.org.facturasCobradas} previo={data.anterior?.org?.facturasCobradas} /></dd></div>
            <div><dt className="text-[var(--color-text-muted)]">Tickets nuevos / resueltos</dt><dd className="font-semibold text-[var(--color-text)]">{data.actual.org.ticketsNuevos} / {data.actual.org.ticketsResueltos}</dd></div>
            <div><dt className="text-[var(--color-text-muted)]">Legajos: altas / actualizados</dt><dd className="font-semibold text-[var(--color-text)]">{data.actual.org.legajosNuevos} / {data.actual.org.legajosActualizados}</dd></div>
          </dl>
        </section>
      )}

      {/* Derivaciones entre sectores (sólo dirección) */}
      {data?.derivaciones && (
        <section aria-label="Derivaciones entre sectores" className="surface rounded-2xl overflow-hidden">
          <h2 className="px-4 py-3 border-b border-[var(--color-border)] text-base font-semibold text-[var(--color-text)]">
            Derivaciones entre sectores ({data.derivaciones.total})
          </h2>
          {data.derivaciones.porArea.length === 0 ? (
            <p className="px-4 py-3 text-sm text-[var(--color-text-muted)]">No hubo derivaciones en el período. Se hacen desde cada ticket con el botón “Derivar”.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[var(--color-text-muted)]">
                    <th scope="col" className="px-4 py-2 font-medium">Sector</th>
                    <th scope="col" className="px-3 py-2 font-medium text-right">Derivó</th>
                    <th scope="col" className="px-3 py-2 font-medium text-right">Recibió</th>
                    <th scope="col" className="px-3 py-2 font-medium text-right">Resueltas</th>
                    <th scope="col" className="px-3 py-2 font-medium text-right">Tiempo promedio de resolución</th>
                  </tr>
                </thead>
                <tbody>
                  {data.derivaciones.porArea.map(f => (
                    <tr key={f.area} className="border-t border-[var(--color-border)]">
                      <td className="px-4 py-2 text-[var(--color-text)]">{f.label}</td>
                      <td className="px-3 py-2 text-right">{f.enviadas}</td>
                      <td className="px-3 py-2 text-right">{f.recibidas}</td>
                      <td className="px-3 py-2 text-right">{f.resueltas}</td>
                      <td className="px-3 py-2 text-right">{f.promedioHorasResolucion == null ? '—' : f.promedioHorasResolucion < 24 ? `${f.promedioHorasResolucion} h` : `${Math.round(f.promedioHorasResolucion / 24 * 10) / 10} días`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {data && data.actual.reconstruidos > 0 && (
        <p className="text-xs text-[var(--color-text-muted)] flex items-start gap-1.5">
          <Info size={13} className="mt-0.5 shrink-0" aria-hidden />
          {data.actual.reconstruidos} {data.actual.reconstruidos === 1 ? 'día se reconstruyó' : 'días se reconstruyeron'} a partir de los datos cargados (anteriores al reporte automático). Las cantidades del día son exactas; los pendientes y vencidos reflejan el momento de la reconstrucción.
        </p>
      )}
    </div>
  )
}
