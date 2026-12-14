'use client'

// Semáforo de estado comercial + alerta interna + resumen de todo lo
// relacionado (ficha única de Empresa/Cliente — pedido de Abba, dic. 2026).

import { useState } from 'react'
import Link from 'next/link'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Pencil, TrendingUp, FileText, LifeBuoy, Receipt, CheckSquare } from 'lucide-react'
import toast from 'react-hot-toast'
import { ESTADOS_COMERCIALES, estadoComercialMeta } from '@/lib/estado-comercial'
import { formatCurrency } from '@/lib/utils'
import type { Empresa } from '@/types'

export function EstadoComercialBadge({ estado, manual }: { estado?: string | null; manual?: boolean }) {
  if (!estado) return null
  const m = estadoComercialMeta(estado)
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold px-2 py-0.5 rounded-full whitespace-nowrap"
      style={{ background: `${m.color}1f`, color: m.color, border: `1px solid ${m.color}66` }}
      title={manual === false ? `${m.label} (automático)` : m.label}>
      <span className="w-2 h-2 rounded-full" style={{ background: m.color }} aria-hidden />
      {m.label}
    </span>
  )
}

export function AlertaInternaBanner({ texto }: { texto?: string | null }) {
  if (!texto) return null
  return (
    <div role="alert" className="flex items-start gap-2 rounded-xl px-4 py-3 text-sm font-medium"
      style={{ background: 'rgba(239,68,68,0.08)', border: '2px solid rgba(239,68,68,0.5)', color: '#b91c1c' }}>
      <AlertTriangle size={18} className="shrink-0 mt-0.5" aria-hidden />
      <span><span className="font-bold">Alerta interna: </span>{texto}</span>
    </div>
  )
}

export function EstadoYAlertaPanel({ empresa, canEdit }: { empresa: Empresa; canEdit: boolean }) {
  const qc = useQueryClient()
  const [editAlerta, setEditAlerta] = useState(false)
  const [alerta, setAlerta] = useState(empresa.alertaInterna ?? '')
  const [saving, setSaving] = useState(false)

  const guardar = async (data: { estadoComercial?: string | null; alertaInterna?: string | null }) => {
    setSaving(true)
    try {
      const r = await fetch(`/api/empresas/${empresa.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'No se pudo guardar')
      qc.invalidateQueries({ queryKey: ['empresa', empresa.id] })
      qc.invalidateQueries({ queryKey: ['empresas'] })
      qc.invalidateQueries({ queryKey: ['empresas-clientes'] })
      setEditAlerta(false)
      toast.success('Guardado')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const r = empresa.resumen
  const manual = !!empresa.estadoComercial
  const saldo = r ? Object.entries(r.saldoPendiente).map(([c, v]) => formatCurrency(v, c)).join(' + ') : ''

  return (
    <div className="space-y-3">
      <AlertaInternaBanner texto={empresa.alertaInterna} />

      <div className="rounded-2xl p-5 space-y-4" style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)' }}>
        {/* Estado comercial */}
        <div className="flex items-center gap-3 flex-wrap">
          <span className="text-sm font-medium" style={{ color: 'var(--color-text-muted)' }}>Estado comercial:</span>
          <EstadoComercialBadge estado={empresa.estadoEfectivo} manual={manual} />
          {!manual && <span className="text-xs" style={{ color: 'var(--color-text-muted)' }}>(automático, según si es cliente y sus oportunidades)</span>}
          {canEdit && (
            <>
              <label htmlFor="estado-comercial" className="sr-only">Cambiar estado comercial</label>
              <select id="estado-comercial" disabled={saving}
                value={empresa.estadoComercial ?? ''}
                onChange={e => guardar({ estadoComercial: e.target.value || null })}
                className="text-sm rounded-lg px-3 py-1.5 bg-[var(--color-surface)] border border-[var(--color-border-strong)] text-[var(--color-text)]">
                <option value="">Automático</option>
                {ESTADOS_COMERCIALES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </>
          )}
        </div>

        {/* Alerta interna */}
        {canEdit && (
          editAlerta ? (
            <form className="space-y-2" onSubmit={e => { e.preventDefault(); guardar({ alertaInterna: alerta }) }}>
              <label htmlFor="alerta-interna" className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>
                Alerta interna (la ve todo el equipo al abrir esta ficha)
              </label>
              <textarea id="alerta-interna" value={alerta} onChange={e => setAlerta(e.target.value)} rows={2} maxLength={1000}
                placeholder="Ej.: Deuda pendiente — no vender sin autorización de administración"
                className="w-full text-sm rounded-lg px-3 py-2 bg-[var(--color-surface)] border border-[var(--color-border-strong)] text-[var(--color-text)]" />
              <div className="flex gap-2">
                <button type="submit" disabled={saving} className="text-sm px-3 py-1.5 rounded-lg text-white font-medium" style={{ background: 'var(--color-primary)' }}>Guardar</button>
                {empresa.alertaInterna && (
                  <button type="button" disabled={saving} onClick={() => { setAlerta(''); guardar({ alertaInterna: null }) }}
                    className="text-sm px-3 py-1.5 rounded-lg border border-[var(--color-border-strong)] text-[var(--color-text)]">Quitar alerta</button>
                )}
                <button type="button" onClick={() => { setAlerta(empresa.alertaInterna ?? ''); setEditAlerta(false) }}
                  className="text-sm px-3 py-1.5 rounded-lg text-[var(--color-text-muted)]">Cancelar</button>
              </div>
            </form>
          ) : (
            <button type="button" onClick={() => setEditAlerta(true)}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--color-primary)] hover:underline">
              <Pencil size={13} aria-hidden /> {empresa.alertaInterna ? 'Editar alerta interna' : 'Agregar alerta interna'}
            </button>
          )
        )}

        {/* Todo lo relacionado */}
        {r && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
            <div className="rounded-xl px-3 py-2.5" style={{ border: '1px solid var(--color-border)' }}>
              <span className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--color-text-muted)' }}><TrendingUp size={13} aria-hidden /> Oportunidades abiertas</span>
              <span className="text-lg font-bold" style={{ color: 'var(--color-text)' }}>{r.dealsAbiertos.length}</span>
            </div>
            <a href="#cotizaciones" className="rounded-xl px-3 py-2.5 hover:ring-2 hover:ring-[var(--color-primary)] transition" style={{ border: '1px solid var(--color-border)' }}>
              <span className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--color-text-muted)' }}><FileText size={13} aria-hidden /> Cotizaciones</span>
              <span className="text-lg font-bold" style={{ color: 'var(--color-text)' }}>{r.cotizaciones}</span>
            </a>
            <div className="rounded-xl px-3 py-2.5" style={{ border: '1px solid var(--color-border)' }}>
              <span className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--color-text-muted)' }}><LifeBuoy size={13} aria-hidden /> Tickets abiertos</span>
              <span className="text-lg font-bold" style={{ color: 'var(--color-text)' }}>{r.ticketsAbiertos}</span>
            </div>
            <div className="rounded-xl px-3 py-2.5" style={{ border: '1px solid var(--color-border)' }}>
              <span className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--color-text-muted)' }}><Receipt size={13} aria-hidden /> Facturas pendientes</span>
              <span className="text-lg font-bold" style={{ color: r.facturasPendientes ? '#b91c1c' : 'var(--color-text)' }}>{r.facturasPendientes}</span>
              {r.facturasPendientes > 0 && <span className="block text-xs" style={{ color: 'var(--color-text-muted)' }}>{saldo}</span>}
            </div>
            <div className="rounded-xl px-3 py-2.5" style={{ border: '1px solid var(--color-border)' }}>
              <span className="flex items-center gap-1.5 text-xs" style={{ color: 'var(--color-text-muted)' }}><CheckSquare size={13} aria-hidden /> Tareas pendientes</span>
              <span className="text-lg font-bold" style={{ color: 'var(--color-text)' }}>{r.tareasPendientes}</span>
            </div>
          </div>
        )}
        {r && r.dealsAbiertos.length > 0 && (
          <ul className="text-sm space-y-1">
            {r.dealsAbiertos.map(d => (
              <li key={d.id}>
                <Link href={`/pipeline?dealId=${d.id}`} className="hover:underline" style={{ color: 'var(--color-text)' }}>
                  {d.title}
                </Link>
                <span style={{ color: 'var(--color-text-muted)' }}> · {d.stage.toLowerCase()} · {formatCurrency(d.amount, d.currency)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
