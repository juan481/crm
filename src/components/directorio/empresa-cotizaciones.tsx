'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  FileText, Calendar, Send, Clock, CheckCircle2, XCircle, AlertTriangle,
  Copy, Receipt, ExternalLink,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { formatMoneyExact } from '@/lib/utils'
import { useAuthStore } from '@/store/auth-store'
import { useModuleAccess } from '@/hooks/use-module-access'

interface CotizacionRow {
  id: string; ref: string; recipientName: string; total: number; finalTotal?: number | null
  currency: string; status: string; createdAt: string
  items: Array<{ name: string; quantity: number }>
  user: { name: string } | null
  facturaEmitida?: { id: string; numeroInterno: string | null } | null
}

const STATUS_INFO: Record<string, { label: string; color: string; icon: React.ReactNode }> = {
  GUARDADA:  { label: 'Guardada',  color: '#94a3b8', icon: <Clock         size={11} /> },
  ENVIADA:   { label: 'Enviada',   color: '#60a5fa', icon: <Send          size={11} /> },
  ACEPTADA:  { label: 'Aceptada',  color: '#34d399', icon: <CheckCircle2  size={11} /> },
  RECHAZADA: { label: 'Rechazada', color: '#f87171', icon: <XCircle       size={11} /> },
  VENCIDA:   { label: 'Vencida',   color: '#fbbf24', icon: <AlertTriangle size={11} /> },
}

export function EmpresaCotizaciones({ empresaId }: { empresaId: string }) {
  const router = useRouter()
  const qc = useQueryClient()
  const { user } = useAuthStore()
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const [billingId, setBillingId] = useState<string | null>(null)

  const isAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN'
  const hasCotizaciones = useModuleAccess('cotizaciones')
  const hasCotizador = useModuleAccess('cotizador')
  const hasFacturas = useModuleAccess('facturas')
  const canCotizar = isAdmin || user?.role === 'SELLER' || hasCotizaciones === true || hasCotizador === true
  const canFacturar = isAdmin || (user?.role === 'ADMINISTRATIVO' ? hasFacturas !== false : hasFacturas === true)

  const { data, isLoading } = useQuery({
    queryKey: ['cotizaciones-empresa', empresaId],
    queryFn: async () => {
      const res = await fetch(`/api/cotizaciones?empresaId=${empresaId}&limit=20`)
      if (!res.ok) return { data: [] }
      return res.json()
    },
    staleTime: 60_000,
  })

  const cotizaciones: CotizacionRow[] = data?.data ?? []

  const invalidar = (cotId: string) => {
    qc.invalidateQueries({ queryKey: ['cotizaciones-empresa', empresaId] })
    qc.invalidateQueries({ queryKey: ['cotizaciones'] })
    qc.invalidateQueries({ queryKey: ['cotizacion', cotId] })
    qc.invalidateQueries({ queryKey: ['empresa', empresaId] })
  }

  const handleConfirmar = async (c: CotizacionRow) => {
    setConfirmingId(c.id)
    try {
      const res = await fetch(`/api/cotizaciones/${c.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'ACEPTADA' }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { toast.error(json.error ?? 'No se pudo confirmar la cotización'); return }
      toast.success(canFacturar ? `${c.ref} confirmada — ya podés facturarla` : `${c.ref} confirmada`)
      invalidar(c.id)
    } catch {
      toast.error('Error de conexión')
    } finally {
      setConfirmingId(null)
    }
  }

  const handleFacturar = async (c: CotizacionRow) => {
    setBillingId(c.id)
    try {
      const res = await fetch(`/api/cotizaciones/${c.id}/emitir-factura`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { toast.error(json.error ?? 'No se pudo emitir la factura'); return }
      toast.success(`Factura ${json.data?.numeroInterno ?? ''} emitida`.trim())
      invalidar(c.id)
      qc.invalidateQueries({ queryKey: ['invoices'] })
    } catch {
      toast.error('Error de conexión')
    } finally {
      setBillingId(null)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <FileText size={16} style={{ color: 'var(--color-primary)' }} />
        <h2 className="text-base font-semibold" style={{ color: 'var(--color-text)' }}>
          Historial de Cotizaciones
        </h2>
        {cotizaciones.length > 0 && (
          <span className="text-xs px-2 py-0.5 rounded-full"
            style={{ background: 'var(--color-surface-raised)', color: 'var(--color-text-muted)' }}>
            {cotizaciones.length}
          </span>
        )}
      </div>

      {isLoading ? (
        <div className="space-y-2">
          {[1, 2].map(i => (
            <div key={i} className="h-14 rounded-xl animate-pulse" style={{ background: 'var(--color-border)' }} />
          ))}
        </div>
      ) : cotizaciones.length === 0 ? (
        <p className="text-sm py-6 text-center" style={{ color: 'var(--color-text-muted)' }}>
          No hay cotizaciones emitidas para esta empresa aún.
        </p>
      ) : (
        <div className="rounded-2xl overflow-x-auto" style={{ border: '1px solid var(--color-border)' }}>
          <table className="w-full text-sm">
            <thead>
              <tr style={{ background: 'var(--color-surface-raised)', borderBottom: '1px solid var(--color-border)' }}>
                <th className="px-4 py-2.5 text-left text-xs font-semibold" style={{ color: 'var(--color-text-muted)' }}>Ref</th>
                <th className="px-4 py-2.5 text-left text-xs font-semibold hidden md:table-cell" style={{ color: 'var(--color-text-muted)' }}>Servicios</th>
                <th className="px-4 py-2.5 text-right text-xs font-semibold" style={{ color: 'var(--color-text-muted)' }}>Total</th>
                <th className="px-4 py-2.5 text-center text-xs font-semibold" style={{ color: 'var(--color-text-muted)' }}>Estado</th>
                <th className="px-4 py-2.5 text-left text-xs font-semibold hidden lg:table-cell" style={{ color: 'var(--color-text-muted)' }}>Fecha</th>
                <th className="px-4 py-2.5 text-right text-xs font-semibold" style={{ color: 'var(--color-text-muted)' }}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {cotizaciones.map(c => {
                const info      = STATUS_INFO[c.status] ?? STATUS_INFO.GUARDADA
                const services  = Array.isArray(c.items)
                  ? c.items.map(i => i.quantity > 1 ? `${i.name} ×${i.quantity}` : i.name).join(', ')
                  : '—'
                const date      = new Date(c.createdAt).toLocaleDateString('es-AR', { day: 'numeric', month: 'short', year: 'numeric' })
                const busy      = confirmingId === c.id || billingId === c.id

                return (
                  <tr
                    key={c.id}
                    onClick={() => router.push(`/cotizaciones/${c.id}`)}
                    className="cursor-pointer hover:bg-[var(--color-surface-raised)] transition-colors"
                    style={{ borderBottom: '1px solid var(--color-border)' }}
                  >
                    <td className="px-4 py-2.5">
                      <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold hover:underline" style={{ color: 'var(--color-primary)' }}>
                        {c.ref}
                        <ExternalLink size={11} className="opacity-60" aria-hidden />
                      </span>
                    </td>
                    <td className="px-4 py-2.5 hidden md:table-cell">
                      <p className="text-xs line-clamp-1" style={{ color: 'var(--color-text-muted)' }}>{services}</p>
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      <span className="text-sm font-bold" style={{ color: 'var(--color-text)' }}>
                        {formatMoneyExact(c.finalTotal ?? c.total, c.currency)}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-center whitespace-nowrap">
                      <div className="inline-flex flex-col items-center gap-0.5">
                        <span className="inline-flex items-center gap-1 text-xs font-medium" style={{ color: info.color }}>
                          {info.icon}{info.label}
                        </span>
                        {c.facturaEmitida && (
                          <span className="text-[11px] font-mono text-emerald-500">
                            {c.facturaEmitida.numeroInterno ?? 'Facturada'}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 hidden lg:table-cell whitespace-nowrap">
                      <span className="flex items-center gap-1 text-xs" style={{ color: 'var(--color-text-muted)' }}>
                        <Calendar size={10} />{date}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right" onClick={e => e.stopPropagation()}>
                      <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                        {canCotizar && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => router.push(`/cotizador?duplicarDe=${c.id}`)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors hover:border-[var(--color-primary)] disabled:opacity-50"
                            style={{ borderColor: 'var(--color-border)', color: 'var(--color-text)', background: 'var(--color-surface)' }}
                            title="Cargar en el Cotizador para actualizar precios o ítems"
                          >
                            <Copy size={11} aria-hidden /> Actualizar
                          </button>
                        )}
                        {canCotizar && c.status !== 'ACEPTADA' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleConfirmar(c)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50"
                            style={{ background: 'rgba(16,185,129,0.14)', color: '#10b981', border: '1px solid rgba(16,185,129,0.35)' }}
                            title="Marcar cotización como Aceptada"
                          >
                            <CheckCircle2 size={11} aria-hidden />
                            {confirmingId === c.id ? 'Confirmando…' : 'Confirmar'}
                          </button>
                        )}
                        {c.status === 'ACEPTADA' && !c.facturaEmitida && canFacturar && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleFacturar(c)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                            style={{ background: 'var(--color-primary)' }}
                            title="Emitir factura de esta cotización"
                          >
                            <Receipt size={11} aria-hidden />
                            {billingId === c.id ? 'Facturando…' : 'Facturar'}
                          </button>
                        )}
                        {c.facturaEmitida && canFacturar && (
                          <button
                            type="button"
                            onClick={() => router.push('/facturas')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors hover:border-[var(--color-primary)]"
                            style={{ borderColor: 'var(--color-border)', color: 'var(--color-text-muted)', background: 'var(--color-surface)' }}
                            title="Ver en Facturación"
                          >
                            <Receipt size={11} aria-hidden /> Ver factura
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
