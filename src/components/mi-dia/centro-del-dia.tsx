'use client'

// Centro de gestión diaria (pedido de Abba, dic. 2026): indicadores del día
// según perfil, alertas de vencidas que NO desaparecen hasta resolverse,
// calendario mes/semana/día con la cantidad de agendas por día, y — para un
// gerente/supervisor — la misma vista consolidada de su equipo.

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle, CalendarDays, ChevronLeft, ChevronRight, Users, Target, Phone, FileText, Send,
  Handshake, CalendarCheck, Clock, ListTodo, Trophy, CheckCircle2,
} from 'lucide-react'
import { argentinaDayKey } from '@/lib/timezone'

type Vista = 'mes' | 'semana' | 'dia'
type Indicadores = {
  leadsActivos: number; enNegociacion: number; clientesContactados: number; cotizacionesRealizadas: number
  cotizacionesEnviadas: number; ventasConcretadas: number; agendasDelDia: number; seguimientosPendientes: number
  tareasVencidas: number; actividadesPendientes: number; tareasResueltas: number; minutosRegistrados: number
}
type TaskItem = {
  id: string; title: string; status: string; priority: string; dueDate: string; dealId: string | null
  assignedTo: { id: string; name: string } | null; empresa: { id: string; name: string } | null
  deal: { id: string; title: string } | null; diasAtraso?: number
}
type Resumen = {
  hoy: string
  personas: { id: string; name: string; role: string }[]
  indicadores: Indicadores
  equipo: ({ user: { id: string; name: string } } & Indicadores)[] | null
  vencidas: TaskItem[]
  ticketsVencidos: { id: string; number: number; title: string; slaDueAt: string; assignedTo: { name: string } | null; empresa: { name: string } | null }[]
  agenda: TaskItem[]
  contactados?: { key: string; nombre: string; href: string; hora: string; userName: string | null; tipo: string; notas: number }[]
}

const DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

// Todo sobre claves "YYYY-MM-DD" en UTC, igual que Task.dueDate (sin pasar
// por la timezone del navegador).
const toKey = (d: Date) => d.toISOString().slice(0, 10)
const fromKey = (k: string) => new Date(`${k}T00:00:00.000Z`)
const addDays = (k: string, n: number) => { const d = fromKey(k); d.setUTCDate(d.getUTCDate() + n); return toKey(d) }
const dowLunes = (k: string) => (fromKey(k).getUTCDay() + 6) % 7 // 0 = lunes

function rango(vista: Vista, foco: string): { desde: string; hasta: string } {
  if (vista === 'dia') return { desde: foco, hasta: foco }
  if (vista === 'semana') { const desde = addDays(foco, -dowLunes(foco)); return { desde, hasta: addDays(desde, 6) } }
  const d = fromKey(foco)
  const primero = toKey(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)))
  const ultimo = toKey(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)))
  return { desde: addDays(primero, -dowLunes(primero)), hasta: addDays(ultimo, 6 - dowLunes(ultimo)) }
}

function etiquetaDia(k: string) {
  const d = fromKey(k)
  return `${DIAS[dowLunes(k)]} ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}`
}

function horas(min: number) {
  if (!min) return '0 h'
  const h = Math.floor(min / 60), m = min % 60
  return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`
}

function linkDeTarea(t: TaskItem) {
  return t.dealId ? `/pipeline?dealId=${t.dealId}` : `/tareas/${t.id}`
}

export function CentroDelDia({ esComercial }: { esComercial: boolean }) {
  const hoy = argentinaDayKey()
  const [vista, setVista] = useState<Vista>('mes')
  const [foco, setFoco] = useState(hoy)
  const [ver, setVer] = useState('yo')
  const [diaAbierto, setDiaAbierto] = useState<string | null>(hoy)
  const [verContactados, setVerContactados] = useState(false)
  const { desde, hasta } = rango(vista, foco)

  const { data, isLoading, isError } = useQuery<Resumen>({
    queryKey: ['mi-dia-resumen', ver, desde, hasta],
    queryFn: async () => {
      const r = await fetch(`/api/mi-dia/resumen?ver=${encodeURIComponent(ver)}&desde=${desde}&hasta=${hasta}`)
      if (!r.ok) throw new Error('resumen')
      return r.json()
    },
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  })

  const porDia = useMemo(() => {
    const m = new Map<string, TaskItem[]>()
    for (const t of data?.agenda ?? []) {
      const k = t.dueDate.slice(0, 10)
      m.set(k, [...(m.get(k) ?? []), t])
    }
    return m
  }, [data?.agenda])

  const mover = (dir: -1 | 1) => {
    if (vista === 'dia') setFoco(addDays(foco, dir))
    else if (vista === 'semana') setFoco(addDays(foco, 7 * dir))
    else { const d = fromKey(foco); setFoco(toKey(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + dir, 1)))) }
  }
  const titulo = vista === 'mes'
    ? `${MESES[fromKey(foco).getUTCMonth()]} ${fromKey(foco).getUTCFullYear()}`
    : vista === 'semana' ? `Semana del ${etiquetaDia(desde)}` : etiquetaDia(foco)

  const ind = data?.indicadores
  const kpis = ind ? [
    ...(esComercial ? [
      { label: 'Leads activos', value: ind.leadsActivos, icon: <Target size={16} />, href: '/pipeline' },
      { label: 'Clientes contactados hoy', value: ind.clientesContactados, icon: <Phone size={16} />, onClick: () => setVerContactados(v => !v) },
      { label: 'Cotizaciones hoy', value: ind.cotizacionesRealizadas, icon: <FileText size={16} />, href: '/cotizaciones' },
      { label: 'Cotizaciones enviadas hoy', value: ind.cotizacionesEnviadas, icon: <Send size={16} /> },
      { label: 'En negociación', value: ind.enNegociacion, icon: <Handshake size={16} />, href: '/pipeline' },
      { label: 'Ventas cerradas hoy', value: ind.ventasConcretadas, icon: <Trophy size={16} /> },
    ] : []),
    { label: 'Agendas de hoy', value: ind.agendasDelDia, icon: <CalendarCheck size={16} /> },
    { label: 'Seguimientos pendientes', value: ind.seguimientosPendientes, icon: <Clock size={16} />, href: '/pipeline?agenda=1' },
    { label: 'Tareas vencidas', value: ind.tareasVencidas, icon: <AlertTriangle size={16} />, alerta: ind.tareasVencidas > 0 },
    { label: 'Actividades pendientes', value: ind.actividadesPendientes, icon: <ListTodo size={16} />, href: '/tareas' },
    { label: 'Resueltas hoy', value: ind.tareasResueltas, icon: <CheckCircle2 size={16} /> },
    { label: 'Tiempo registrado hoy', value: horas(ind.minutosRegistrados), icon: <Clock size={16} /> },
  ] : []

  const totalVencidas = (data?.vencidas.length ?? 0) + (data?.ticketsVencidos.length ?? 0)

  return (
    <div className="space-y-5">
      {/* Selector de quién (sólo si supervisa a alguien) */}
      {(data?.personas.length ?? 0) > 1 && (
        <div className="flex items-center gap-2 flex-wrap">
          <Users size={16} className="text-[var(--color-text-muted)]" aria-hidden />
          <label htmlFor="mi-dia-ver" className="text-sm font-medium text-[var(--color-text)]">Ver:</label>
          <select id="mi-dia-ver" value={ver} onChange={e => setVer(e.target.value)}
            className="text-sm rounded-lg px-3 py-2 bg-[var(--color-surface)] border border-[var(--color-border-strong)] text-[var(--color-text)]">
            <option value="yo">Mi actividad</option>
            <option value="equipo">Todo mi equipo</option>
            {data!.personas.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      )}

      {isError && (
        <div role="alert" className="flex items-center gap-2 p-3 rounded-xl text-sm" style={{ background: 'rgba(239,68,68,0.1)', color: '#dc2626' }}>
          <AlertTriangle size={16} /> No se pudo cargar el resumen. Probá de nuevo en un momento.
        </div>
      )}

      {/* Alertas persistentes de vencidas */}
      {totalVencidas > 0 && (
        <section role="alert" aria-label="Tareas vencidas" className="rounded-2xl p-4"
          style={{ background: 'rgba(239,68,68,0.08)', border: '2px solid rgba(239,68,68,0.55)' }}>
          <div className="flex items-center gap-2 mb-2">
            <AlertTriangle size={20} style={{ color: '#dc2626' }} aria-hidden />
            <h2 className="text-base font-bold" style={{ color: '#dc2626' }}>
              {totalVencidas} {totalVencidas === 1 ? 'pendiente vencido' : 'pendientes vencidos'} — quedan acá hasta que se resuelvan
            </h2>
          </div>
          <ul className="space-y-1.5 max-h-72 overflow-y-auto">
            {data!.vencidas.map(t => (
              <li key={t.id}>
                <Link href={linkDeTarea(t)} className="flex items-center gap-2 flex-wrap rounded-lg px-3 py-2 bg-[var(--color-surface)] hover:ring-2 hover:ring-red-400 transition">
                  <span className="text-xs font-bold px-2 py-0.5 rounded-full text-white" style={{ background: '#dc2626' }}>
                    {t.diasAtraso === 1 ? 'Venció ayer' : `Vencida hace ${t.diasAtraso} días`}
                  </span>
                  <span className="text-sm font-medium text-[var(--color-text)]">{t.dealId ? 'Seguimiento: ' : ''}{t.title}</span>
                  {(t.empresa?.name || t.deal?.title) && <span className="text-xs text-[var(--color-text-muted)]">· {t.empresa?.name ?? t.deal?.title}</span>}
                  {ver !== 'yo' && t.assignedTo && <span className="text-xs text-[var(--color-text-muted)]">· {t.assignedTo.name}</span>}
                  <ChevronRight size={14} className="ml-auto text-[var(--color-text-subtle)]" aria-hidden />
                </Link>
              </li>
            ))}
            {data!.ticketsVencidos.map(t => (
              <li key={t.id}>
                <Link href={`/tickets/${t.id}`} className="flex items-center gap-2 flex-wrap rounded-lg px-3 py-2 bg-[var(--color-surface)] hover:ring-2 hover:ring-red-400 transition">
                  <span className="text-xs font-bold px-2 py-0.5 rounded-full text-white" style={{ background: '#dc2626' }}>SLA vencido</span>
                  <span className="text-sm font-medium text-[var(--color-text)]">Ticket #{t.number} · {t.title}</span>
                  {t.empresa?.name && <span className="text-xs text-[var(--color-text-muted)]">· {t.empresa.name}</span>}
                  {ver !== 'yo' && t.assignedTo && <span className="text-xs text-[var(--color-text-muted)]">· {t.assignedTo.name}</span>}
                  <ChevronRight size={14} className="ml-auto text-[var(--color-text-subtle)]" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Indicadores */}
      <section aria-label="Resumen del día">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {isLoading && !ind
            ? Array.from({ length: 8 }).map((_, i) => <div key={i} className="surface rounded-2xl h-[84px] animate-pulse" />)
            : kpis.map(k => {
              const contenido = (
                <div className={`surface rounded-2xl p-4 h-full ${k.alerta ? 'ring-2 ring-red-500' : ''}`}>
                  <div className="flex items-center gap-2 text-[var(--color-text-muted)]" style={k.alerta ? { color: '#dc2626' } : undefined}>
                    {k.icon}<span className="text-sm font-medium">{k.label}</span>
                  </div>
                  <p className="text-2xl font-bold mt-1 text-[var(--color-text)]" style={k.alerta ? { color: '#dc2626' } : undefined}>{k.value}</p>
                </div>
              )
              if ('onClick' in k && k.onClick) {
                return (
                  <button key={k.label} type="button" onClick={k.onClick} aria-expanded={verContactados}
                    className="block text-left w-full hover:opacity-90">{contenido}</button>
                )
              }
              return k.href
                ? <Link key={k.label} href={k.href} className="block hover:opacity-90">{contenido}</Link>
                : <div key={k.label}>{contenido}</div>
            })}
        </div>
        {verContactados && (
          <div className="surface rounded-2xl p-4 mt-3">
            <p className="text-sm font-semibold text-[var(--color-text)] mb-2">Contactados hoy</p>
            {(data?.contactados?.length ?? 0) === 0 ? (
              <p className="text-sm text-[var(--color-text-muted)]">
                Todavía nada. Cuenta toda nota de llamada, reunión, chat, conversación o envío de cotización, y cualquier nota con minutos cargados.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--color-border)]">
                {data!.contactados!.map(c => (
                  <li key={c.key}>
                    <Link href={c.href} className="flex items-center gap-3 py-2 text-sm hover:underline">
                      <span className="text-[var(--color-text-muted)] tabular-nums w-11 shrink-0">{c.hora}</span>
                      <span className="font-medium text-[var(--color-text)] flex-1 min-w-0 truncate">{c.nombre}</span>
                      {c.notas > 1 && <span className="text-xs text-[var(--color-text-muted)]">{c.notas} notas</span>}
                      {ver !== 'yo' && c.userName && <span className="text-xs text-[var(--color-text-muted)]">{c.userName}</span>}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Equipo (vista consolidada del gerente) */}
      {data?.equipo && data.equipo.length > 0 && (
        <section aria-label="Mi equipo" className="surface rounded-2xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[var(--color-text-muted)] border-b border-[var(--color-border)]">
                <th className="px-4 py-3 font-semibold">Persona</th>
                <th className="px-3 py-3 font-semibold">Vencidas</th>
                <th className="px-3 py-3 font-semibold">Agendas hoy</th>
                <th className="px-3 py-3 font-semibold">Seguimientos</th>
                <th className="px-3 py-3 font-semibold">Contactados</th>
                <th className="px-3 py-3 font-semibold">Cotizaciones</th>
                <th className="px-3 py-3 font-semibold">Negociación</th>
                <th className="px-3 py-3 font-semibold">Tiempo reg.</th>
              </tr>
            </thead>
            <tbody>
              {data.equipo.map(f => (
                <tr key={f.user.id} className="border-b border-[var(--color-border)] last:border-0 hover:bg-[var(--color-surface-raised)] cursor-pointer"
                  onClick={() => setVer(f.user.id)}>
                  <td className="px-4 py-3 font-medium text-[var(--color-text)]">{f.user.name}</td>
                  <td className="px-3 py-3 font-bold" style={{ color: f.tareasVencidas ? '#dc2626' : undefined }}>{f.tareasVencidas}</td>
                  <td className="px-3 py-3">{f.agendasDelDia}</td>
                  <td className="px-3 py-3">{f.seguimientosPendientes}</td>
                  <td className="px-3 py-3">{f.clientesContactados}</td>
                  <td className="px-3 py-3">{f.cotizacionesRealizadas}</td>
                  <td className="px-3 py-3">{f.enNegociacion}</td>
                  <td className="px-3 py-3">{horas(f.minutosRegistrados)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {/* Calendario */}
      <section aria-label="Calendario de agendas" className="surface rounded-2xl p-4">
        <div className="flex items-center gap-2 flex-wrap mb-3">
          <CalendarDays size={18} className="text-[var(--color-primary)]" aria-hidden />
          <h2 className="text-base font-semibold text-[var(--color-text)] capitalize mr-auto">{titulo}</h2>
          <div className="flex rounded-lg overflow-hidden border border-[var(--color-border-strong)]" role="group" aria-label="Vista del calendario">
            {(['mes', 'semana', 'dia'] as Vista[]).map(v => (
              <button key={v} onClick={() => setVista(v)} aria-pressed={vista === v}
                className={`px-3 py-1.5 text-sm font-medium ${vista === v ? 'gradient-bg text-white' : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'}`}>
                {v === 'mes' ? 'Mes' : v === 'semana' ? 'Semana' : 'Día'}
              </button>
            ))}
          </div>
          <button onClick={() => mover(-1)} aria-label="Anterior" className="p-2 rounded-lg border border-[var(--color-border-strong)] hover:bg-[var(--color-surface-raised)]"><ChevronLeft size={16} /></button>
          <button onClick={() => { setFoco(hoy); setDiaAbierto(hoy) }} className="px-3 py-1.5 text-sm font-medium rounded-lg border border-[var(--color-border-strong)] hover:bg-[var(--color-surface-raised)]">Hoy</button>
          <button onClick={() => mover(1)} aria-label="Siguiente" className="p-2 rounded-lg border border-[var(--color-border-strong)] hover:bg-[var(--color-surface-raised)]"><ChevronRight size={16} /></button>
        </div>

        {vista !== 'dia' && (
          <div className="grid grid-cols-7 gap-1">
            {DIAS.map(d => <div key={d} className="text-xs font-semibold text-center text-[var(--color-text-muted)] py-1">{d}</div>)}
            {Array.from({ length: Math.round((fromKey(hasta).getTime() - fromKey(desde).getTime()) / 86_400_000) + 1 }).map((_, i) => {
              const k = addDays(desde, i)
              const items = porDia.get(k) ?? []
              const pendientes = items.filter(t => t.status !== 'HECHA')
              const vencidasDia = k < hoy ? pendientes.length : 0
              const fueraDeMes = vista === 'mes' && fromKey(k).getUTCMonth() !== fromKey(foco).getUTCMonth()
              const sel = diaAbierto === k
              return (
                <button key={k} onClick={() => setDiaAbierto(k)} aria-pressed={sel}
                  aria-label={`${etiquetaDia(k)}: ${items.length} agendas${vencidasDia ? `, ${vencidasDia} vencidas` : ''}`}
                  className={`text-left rounded-lg p-1.5 ${vista === 'semana' ? 'min-h-[90px]' : 'min-h-[64px]'} border transition
                    ${sel ? 'border-[var(--color-primary)] ring-2 ring-[var(--color-primary)]/40' : 'border-[var(--color-border)] hover:border-[var(--color-border-strong)]'}
                    ${fueraDeMes ? 'opacity-45' : ''} ${k === hoy ? 'bg-[var(--color-primary)]/10' : ''}`}>
                  <span className={`text-sm ${k === hoy ? 'font-bold text-[var(--color-primary)]' : 'text-[var(--color-text)]'}`}>{fromKey(k).getUTCDate()}</span>
                  {items.length > 0 && (
                    <span className="mt-1 flex flex-wrap gap-1">
                      <span className="text-xs font-semibold px-1.5 py-0.5 rounded-md text-white" style={{ background: vencidasDia ? '#dc2626' : 'var(--color-primary)' }}>
                        {items.length} {items.length === 1 ? 'agenda' : 'agendas'}
                      </span>
                    </span>
                  )}
                  {vista === 'semana' && items.slice(0, 3).map(t => (
                    <span key={t.id} className={`block text-xs truncate mt-0.5 ${t.status === 'HECHA' ? 'line-through text-[var(--color-text-subtle)]' : 'text-[var(--color-text-muted)]'}`}>{t.title}</span>
                  ))}
                </button>
              )
            })}
          </div>
        )}

        {/* Detalle del día elegido (o vista Día) */}
        {(() => {
          const k = vista === 'dia' ? foco : diaAbierto
          if (!k) return null
          const items = porDia.get(k) ?? []
          return (
            <div className="mt-4">
              <h3 className="text-sm font-semibold text-[var(--color-text)] mb-2">{etiquetaDia(k)} · {items.length} {items.length === 1 ? 'agenda' : 'agendas'}</h3>
              {items.length === 0 ? (
                <p className="text-sm text-[var(--color-text-muted)]">Sin agendas para este día.</p>
              ) : (
                <ul className="space-y-1.5">
                  {items.map(t => {
                    const vencida = t.status !== 'HECHA' && k < hoy
                    return (
                      <li key={t.id}>
                        <Link href={linkDeTarea(t)} className="flex items-center gap-2 flex-wrap rounded-lg px-3 py-2 border border-[var(--color-border)] hover:border-[var(--color-primary)]">
                          {t.status === 'HECHA'
                            ? <span className="text-xs font-semibold px-2 py-0.5 rounded-full" style={{ background: 'rgba(16,185,129,0.15)', color: '#047857' }}>Hecha</span>
                            : vencida
                              ? <span className="text-xs font-bold px-2 py-0.5 rounded-full text-white" style={{ background: '#dc2626' }}>Vencida</span>
                              : <span className="text-xs font-semibold px-2 py-0.5 rounded-full" style={{ background: 'rgba(99,102,241,0.15)', color: 'var(--color-primary)' }}>Pendiente</span>}
                          <span className={`text-sm font-medium ${t.status === 'HECHA' ? 'line-through text-[var(--color-text-subtle)]' : 'text-[var(--color-text)]'}`}>{t.dealId ? 'Seguimiento: ' : ''}{t.title}</span>
                          {(t.empresa?.name || t.deal?.title) && <span className="text-xs text-[var(--color-text-muted)]">· {t.empresa?.name ?? t.deal?.title}</span>}
                          {ver !== 'yo' && t.assignedTo && <span className="text-xs text-[var(--color-text-muted)]">· {t.assignedTo.name}</span>}
                          <ChevronRight size={14} className="ml-auto text-[var(--color-text-subtle)]" aria-hidden />
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          )
        })()}
      </section>
    </div>
  )
}
