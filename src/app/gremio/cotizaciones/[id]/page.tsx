'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Download, MessageCircle, ShoppingCart, Boxes, Wrench, CheckCircle2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatMoneyExact, formatDateTime } from '@/lib/utils'
import { useThemeStore } from '@/store/theme-store'
import { downloadGremioQuotePdf, buildGremioQuoteWhatsappText } from '@/lib/gremio-quote-pdf'
import type { GremioCotizacionLine } from '@/app/api/gremio/cotizaciones/route'
import toast from 'react-hot-toast'

interface CotizacionDetail {
  id: string
  number: number
  clienteNombre: string
  clienteContacto: string | null
  clienteTelefono: string | null
  clienteEmail: string | null
  clienteLocalidad: string | null
  items: GremioCotizacionLine[]
  basePriceMode: string
  margenPct: number
  ivaDiscriminado: boolean
  currency: string
  subtotalNeto: number
  ivaTotal: number
  totalCliente: number
  totalCostoGremio: number
  validityDays: number
  notes: string | null
  status: string
  createdAt: string
  pedido: { id: string; number: number; status: string } | null
  user?: { name: string; email: string }
}

const STATUSES = [
  { value: 'ENVIADA',   label: 'Enviada',   color: 'bg-blue-500/10 text-blue-400 border-blue-500/30' },
  { value: 'ACEPTADA',  label: 'Aceptada',  color: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30' },
  { value: 'RECHAZADA', label: 'Rechazada', color: 'bg-red-500/10 text-red-400 border-red-500/30' },
] as const

export default function GremioCotizacionDetailPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const qc = useQueryClient()
  const primaryColor = useThemeStore((s) => s.primaryColor)
  const [downloading, setDownloading] = useState(false)
  const [converting, setConverting] = useState(false)
  const [updatingStatus, setUpdatingStatus] = useState(false)

  const { data, isLoading, isError } = useQuery({
    queryKey: ['gremio-cotizacion', id],
    queryFn: async () => {
      const res = await fetch(`/api/gremio/cotizaciones/${id}`)
      if (!res.ok) throw new Error('Error al cargar cotización')
      return res.json()
    },
  })

  const cot: CotizacionDetail | undefined = data?.data

  if (isLoading) return <p className="text-sm text-center py-10" style={{ color: 'var(--color-text-muted)' }}>Cargando...</p>
  if (isError || !cot) return <p className="text-sm text-center py-10" style={{ color: 'var(--color-text-muted)' }}>No se encontró la cotización.</p>

  const ref = `COT-${String(cot.number).padStart(4, '0')}`
  const gananciaNeto = Math.round((cot.subtotalNeto - cot.totalCostoGremio) * 100) / 100
  const hasCatalogProducts = cot.items.some((i) => i.productId)

  const outputPayload = {
    number: cot.number,
    createdAt: cot.createdAt,
    emisorNombre: cot.user?.name ?? 'Presupuesto Técnico',
    emisorEmail: cot.user?.email ?? null,
    primaryColor,
    clienteNombre: cot.clienteNombre,
    clienteContacto: cot.clienteContacto,
    clienteTelefono: cot.clienteTelefono,
    clienteEmail: cot.clienteEmail,
    clienteLocalidad: cot.clienteLocalidad,
    items: cot.items,
    ivaDiscriminado: cot.ivaDiscriminado,
    currency: cot.currency,
    validityDays: cot.validityDays,
    notes: cot.notes,
  }

  const handleDownloadPdf = async () => {
    setDownloading(true)
    try {
      await downloadGremioQuotePdf(outputPayload)
    } catch {
      toast.error('No se pudo generar el PDF')
    } finally {
      setDownloading(false)
    }
  }

  const handleWhatsapp = () => {
    const text = buildGremioQuoteWhatsappText(outputPayload)
    const digits = (cot.clienteTelefono ?? '').replace(/\D/g, '')
    const url = digits
      ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
      : `https://wa.me/?text=${encodeURIComponent(text)}`
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  const handleStatusChange = async (status: string) => {
    if (status === cot.status) return
    setUpdatingStatus(true)
    try {
      const res = await fetch(`/api/gremio/cotizaciones/${cot.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      })
      if (!res.ok) { toast.error('No se pudo actualizar el estado'); return }
      qc.invalidateQueries({ queryKey: ['gremio-cotizacion', id] })
      qc.invalidateQueries({ queryKey: ['gremio-cotizaciones'] })
      toast.success('Estado actualizado')
    } catch {
      toast.error('Error de conexión')
    } finally {
      setUpdatingStatus(false)
    }
  }

  const handleConvertToPedido = async () => {
    setConverting(true)
    try {
      const res = await fetch(`/api/gremio/cotizaciones/${cot.id}/pedido`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const json = await res.json()
      if (!res.ok) {
        toast.error(json.error ?? 'Error al generar el pedido')
        return
      }
      qc.invalidateQueries({ queryKey: ['gremio-cotizacion', id] })
      qc.invalidateQueries({ queryKey: ['gremio-cotizaciones'] })
      qc.invalidateQueries({ queryKey: ['gremio-pedidos'] })
      toast.success(`Pedido #${String(json.data.number).padStart(3, '0')} enviado`)
      router.push(`/gremio/pedidos/${json.data.id}`)
    } catch {
      toast.error('Error de conexión')
    } finally {
      setConverting(false)
    }
  }

  return (
    <div className="space-y-4 max-w-3xl w-full mx-auto">
      <div className="flex items-center gap-3">
        <Link href="/gremio/cotizaciones" className="p-2 rounded-lg hover:bg-[var(--color-surface-raised)]">
          <ArrowLeft size={18} style={{ color: 'var(--color-text-muted)' }} />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-bold truncate" style={{ color: 'var(--color-text)' }}>
            {ref} · {cot.clienteNombre}
          </h1>
          <p className="text-xs" style={{ color: 'var(--color-text-subtle)' }}>
            {cot.clienteLocalidad ? `${cot.clienteLocalidad} · ` : ''}{formatDateTime(cot.createdAt)}
          </p>
        </div>
      </div>

      {/* Acciones para enviar al cliente final */}
      <div className="grid grid-cols-2 gap-2">
        <Button onClick={handleDownloadPdf} loading={downloading} className="w-full">
          <Download size={15} className="mr-1.5" /> Descargar PDF
        </Button>
        <Button variant="secondary" onClick={handleWhatsapp} className="w-full">
          <MessageCircle size={15} className="mr-1.5 text-emerald-500" /> WhatsApp
        </Button>
      </div>

      {/* Estado de la cotización */}
      <div className="surface rounded-2xl p-3 flex items-center justify-between gap-2 flex-wrap">
        <span className="text-xs font-medium" style={{ color: 'var(--color-text-muted)' }}>Estado con tu cliente:</span>
        <div className="flex items-center gap-1.5">
          {STATUSES.map((s) => (
            <button
              key={s.value}
              type="button"
              disabled={updatingStatus}
              onClick={() => handleStatusChange(s.value)}
              className={`text-xs font-semibold px-2.5 py-1 rounded-full border transition-all ${
                cot.status === s.value ? s.color : 'border-transparent opacity-50 hover:opacity-80'
              }`}
              style={cot.status !== s.value ? { color: 'var(--color-text-muted)' } : undefined}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {/* Ítems cotizados */}
      <div className="space-y-2">
        {cot.items.map((i, idx) => (
          <div key={`${i.productId ?? 'custom'}-${idx}`} className="surface rounded-2xl p-3 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[var(--color-surface-raised)] flex items-center justify-center shrink-0">
              {i.kind === 'CUSTOM'
                ? <Wrench size={16} className="opacity-50" style={{ color: 'var(--color-text-muted)' }} />
                : <Boxes size={16} className="opacity-30" style={{ color: 'var(--color-text-muted)' }} />}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium truncate" style={{ color: 'var(--color-text)' }}>{i.name}</p>
              <p className="text-xs" style={{ color: 'var(--color-text-subtle)' }}>
                {i.sku ? `${i.sku} · ` : ''}×{i.quantity} · {formatMoneyExact(i.unitPrice, cot.currency)} c/u
              </p>
            </div>
            <p className="text-sm font-bold shrink-0" style={{ color: 'var(--color-text)' }}>
              {formatMoneyExact(i.unitPrice * i.quantity, cot.currency)}
            </p>
          </div>
        ))}
      </div>

      {cot.notes && (
        <div className="surface rounded-2xl p-3">
          <p className="text-xs font-semibold mb-1" style={{ color: 'var(--color-text-subtle)' }}>Notas</p>
          <p className="text-sm" style={{ color: 'var(--color-text)' }}>{cot.notes}</p>
        </div>
      )}

      {/* Totales al cliente + resumen privado del técnico */}
      <div className="surface rounded-2xl p-4 space-y-2">
        <div className="flex items-center justify-between text-sm">
          <span style={{ color: 'var(--color-text-muted)' }}>Subtotal neto al cliente</span>
          <span style={{ color: 'var(--color-text)' }}>{formatMoneyExact(cot.subtotalNeto, cot.currency)}</span>
        </div>
        {cot.ivaDiscriminado && cot.ivaTotal > 0 && (
          <div className="flex items-center justify-between text-xs">
            <span style={{ color: 'var(--color-text-muted)' }}>IVA</span>
            <span style={{ color: 'var(--color-text-subtle)' }}>{formatMoneyExact(cot.ivaTotal, cot.currency)}</span>
          </div>
        )}
        <div className="flex items-center justify-between pt-1 border-t" style={{ borderColor: 'var(--color-border)' }}>
          <span className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
            Total al cliente {cot.ivaDiscriminado ? '(IVA incl.)' : '(neto)'}
          </span>
          <span className="text-xl font-bold" style={{ color: 'var(--color-primary)' }}>
            {formatMoneyExact(cot.totalCliente, cot.currency)}
          </span>
        </div>
        <div className="flex items-center justify-between text-xs pt-1 border-t" style={{ borderColor: 'var(--color-border)' }}>
          <span style={{ color: 'var(--color-text-subtle)' }}>
            Tu costo Gremio equipos: {formatMoneyExact(cot.totalCostoGremio, cot.currency)}
          </span>
          <span className={`font-bold ${gananciaNeto >= 0 ? 'text-emerald-500' : 'text-red-400'}`}>
            Margen: {formatMoneyExact(gananciaNeto, cot.currency)}
          </span>
        </div>
      </div>

      {/* Conversión a Pedido en 1 clic */}
      {cot.pedido ? (
        <Link
          href={`/gremio/pedidos/${cot.pedido.id}`}
          className="surface rounded-2xl p-4 flex items-center justify-between gap-3 border border-emerald-500/30"
        >
          <div className="flex items-center gap-2.5">
            <CheckCircle2 size={18} className="text-emerald-500 shrink-0" />
            <div>
              <p className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
                Pedido #{String(cot.pedido.number).padStart(3, '0')} generado
              </p>
              <p className="text-xs" style={{ color: 'var(--color-text-subtle)' }}>Tocá para ver el estado de tu pedido</p>
            </div>
          </div>
        </Link>
      ) : hasCatalogProducts ? (
        <Button className="w-full" onClick={handleConvertToPedido} loading={converting}>
          <ShoppingCart size={15} className="mr-1.5" /> Pedir estos equipos a precio Gremio
        </Button>
      ) : null}
    </div>
  )
}
