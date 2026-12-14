'use client'

// Derivar un ticket a otro sector (Abba, dic. 2026) + historial de
// derivaciones. Movimiento interno: el cliente no recibe nada.

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRightLeft } from 'lucide-react'
import toast from 'react-hot-toast'
import { AREAS, areaLabel } from '@/lib/areas'

type Derivacion = {
  id: string; deAreaLabel: string | null; aAreaLabel: string; aUserName: string | null
  nota: string | null; createdAt: string; autor: { id: string; name: string }
}

export function TicketDerivaciones({ ticketId, areaOrigen, areaDestino, users }: {
  ticketId: string
  areaOrigen?: string | null
  areaDestino?: string | null
  users: { id: string; name: string }[]
}) {
  const qc = useQueryClient()
  const [abierto, setAbierto] = useState(false)
  const [aArea, setAArea] = useState('')
  const [aUserId, setAUserId] = useState('')
  const [nota, setNota] = useState('')
  const [enviando, setEnviando] = useState(false)

  const { data } = useQuery<{ data: Derivacion[] }>({
    queryKey: ['ticket-derivaciones', ticketId],
    queryFn: async () => {
      const r = await fetch(`/api/tickets/${ticketId}/derivar`)
      if (!r.ok) return { data: [] }
      return r.json()
    },
    staleTime: 30_000,
  })
  const historial = data?.data ?? []

  const derivar = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!aArea) { toast.error('Elegí el sector'); return }
    setEnviando(true)
    try {
      const r = await fetch(`/api/tickets/${ticketId}/derivar`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aArea, aUserId: aUserId || null, nota }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'No se pudo derivar')
      toast.success(`Derivado a ${areaLabel(aArea)}`)
      setAbierto(false); setAArea(''); setAUserId(''); setNota('')
      qc.invalidateQueries({ queryKey: ['ticket-derivaciones', ticketId] })
      qc.invalidateQueries({ queryKey: ['ticket', ticketId] })
      qc.invalidateQueries({ queryKey: ['tickets'] })
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setEnviando(false)
    }
  }

  const campo = 'w-full rounded-xl border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)] px-3 py-2 text-sm'

  return (
    <div className="surface rounded-2xl p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-widest text-[var(--color-text-subtle)]">Sector</p>
        {!abierto && (
          <button type="button" onClick={() => setAbierto(true)}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--color-primary)] hover:underline">
            <ArrowRightLeft size={14} aria-hidden /> Derivar
          </button>
        )}
      </div>
      <p className="text-sm text-[var(--color-text)]">
        {areaDestino ? <>Ahora en <strong>{areaLabel(areaDestino)}</strong></> : 'Sin sector asignado'}
        {areaOrigen && areaOrigen !== areaDestino && <span className="text-[var(--color-text-muted)]"> · originado en {areaLabel(areaOrigen)}</span>}
      </p>

      {abierto && (
        <form onSubmit={derivar} className="space-y-2">
          <div>
            <label htmlFor="derivar-area" className="text-xs text-[var(--color-text-muted)]">Derivar a</label>
            <select id="derivar-area" value={aArea} onChange={e => setAArea(e.target.value)} className={campo} required>
              <option value="">Elegí un sector…</option>
              {AREAS.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="derivar-persona" className="text-xs text-[var(--color-text-muted)]">Persona (opcional — queda asignada)</label>
            <select id="derivar-persona" value={aUserId} onChange={e => setAUserId(e.target.value)} className={campo}>
              <option value="">Que lo tome alguien del sector</option>
              {users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="derivar-nota" className="text-xs text-[var(--color-text-muted)]">Nota para quien lo recibe</label>
            <textarea id="derivar-nota" value={nota} onChange={e => setNota(e.target.value)} rows={2} maxLength={2000}
              placeholder="Ej.: el cliente pidió cotización de cámaras" className={campo} />
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={enviando} className="text-sm px-3 py-1.5 rounded-lg text-white font-medium" style={{ background: 'var(--color-primary)' }}>
              {enviando ? 'Derivando…' : 'Derivar'}
            </button>
            <button type="button" onClick={() => setAbierto(false)} className="text-sm px-3 py-1.5 rounded-lg text-[var(--color-text-muted)]">Cancelar</button>
          </div>
        </form>
      )}

      {historial.length > 0 && (
        <ol className="space-y-2 border-l-2 border-[var(--color-border)] pl-3">
          {historial.map(d => (
            <li key={d.id} className="text-xs text-[var(--color-text-muted)]">
              <span className="text-[var(--color-text)] font-medium">{d.deAreaLabel ?? '—'} → {d.aAreaLabel}</span>
              {d.aUserName && <> · para {d.aUserName}</>}
              <span className="block">{d.autor.name} · {new Date(d.createdAt).toLocaleString('es-AR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
              {d.nota && <span className="block italic">“{d.nota}”</span>}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
