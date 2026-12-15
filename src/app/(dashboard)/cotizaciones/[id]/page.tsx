'use client'

import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft, Download, Mail, MessageCircle, CheckCircle2,
  Clock, Send, Building2, Calendar, DollarSign, FileText, XCircle, AlertTriangle, PackageCheck,
  Copy, Repeat, User, Save, Pencil, Tag, CreditCard, Receipt,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { formatMoneyExact } from '@/lib/utils'
import { loadLogoForPdf, drawPdfHeader, drawValidityNote, drawNotesBox, drawBrandedFooter, drawQuoteTotalsBox, drawTcLegend } from '@/lib/pdf-branding'
import { computeQuoteTotals, medioPagoLabel } from '@/lib/quote-totals'
import { sanitizePdfText } from '@/lib/pdf-text'
import { useAuthStore } from '@/store/auth-store'
import { useModuleAccess } from '@/hooks/use-module-access'
import { AsignarClienteModal } from '@/components/cotizaciones/asignar-cliente-modal'
import toast from 'react-hot-toast'
import { cantidadPdf, sufijoPeriodoPdf } from '@/lib/quote-labels'

const BILLING_LABELS: Record<string, string> = {
  MONTHLY:  'mes',
  ANNUAL:   'año',
  ONE_TIME: 'único',
}

const STATUS_CONFIG = {
  GUARDADA:  { label: 'Guardada',   color: 'text-slate-400',  icon: <Clock          size={13} /> },
  ENVIADA:   { label: 'Enviada',    color: 'text-blue-400',   icon: <Send           size={13} /> },
  ACEPTADA:  { label: 'Aceptada',   color: 'text-emerald-400',icon: <CheckCircle2   size={13} /> },
  RECHAZADA: { label: 'Rechazada',  color: 'text-red-400',    icon: <XCircle        size={13} /> },
  VENCIDA:   { label: 'Vencida',    color: 'text-amber-400',  icon: <AlertTriangle  size={13} /> },
}

interface CotizacionDetail {
  id:             string
  ref:            string
  recipientName:  string
  recipientEmail: string
  total:          number
  discount:       number | null
  finalTotal:     number | null
  currency:       string
  status:         string
  createdAt:      string
  notes:          string | null
  validityDays:   number
  ivaDiscriminado: boolean | null
  priceMode:      string | null
  medioPago?:     string | null
  medioPagoPct?:  number | null
  items:          Array<{ type?: 'SERVICE' | 'PRODUCT'; name: string; price: number; currency: string; billingCycle: string; unit?: string; quantity: number; ivaPct?: number | null; productId?: string; sku?: string | null; serialNumbers?: string[]; itemNotes?: string }>
  entregaGenerada?: boolean
  dealId?:        string | null
  facturaEmitida?: { id: string; numeroInterno: string | null } | null
  empresa:        { id: string; name: string; isCliente?: boolean } | null
  user:           { id: string; name: string } | null
  orgName:        string
  primaryColor:   string
  logoUrl:        string | null
  agentName:      string
  smtpConfigured: boolean
}

export default function CotizacionDetailPage() {
  const { id }   = useParams<{ id: string }>()
  const router   = useRouter()
  const qc       = useQueryClient()

  const [pdfBlobUrl,  setPdfBlobUrl]  = useState<string | null>(null)
  const [pdfBase64,   setPdfBase64]   = useState<string | null>(null)
  const [sendingMail, setSendingMail] = useState(false)
  const [updatingStatus, setUpdatingStatus] = useState(false)
  const [preparando, setPreparando] = useState(false)
  const [facturando, setFacturando] = useState(false)
  const [duplicating, setDuplicating] = useState(false)
  const [convertingCurrency, setConvertingCurrency] = useState(false)
  const [markingCliente, setMarkingCliente] = useState(false)
  const [asignarOpen, setAsignarOpen] = useState(false)
  // Notas/N° de serie por ítem — pedido de Abba (respaldo de garantía). El
  // N° de serie se ingresa como texto libre separado por coma/salto de
  // línea (un equipo puede traer varios si la cantidad es > 1) y se
  // normaliza a array recién al guardar.
  const [editingItems, setEditingItems] = useState(false)
  const [itemDrafts, setItemDrafts] = useState<Record<number, { notes: string; serials: string }>>({})
  const [savingItems, setSavingItems] = useState(false)

  const { user } = useAuthStore()
  const isAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN'
  const hasFacturasModule = useModuleAccess('facturas')
  const canFacturar = isAdmin || (user?.role === 'ADMINISTRATIVO' ? hasFacturasModule !== false : hasFacturasModule === true)
  // "¿Quién vendió esto?" — mismo criterio que Pipeline y el Cotizador
  // (pedido de Abba, Seba 2026-10-02). Vacío = no se toca el vendedor
  // actual; se manda junto con el próximo cambio de estado.
  const [sellerId, setSellerId] = useState('')
  const { data: orgSellers } = useQuery<{ id: string; name: string; role: string }[]>({
    queryKey: ['org-sellers-cotizacion'],
    queryFn: async () => {
      const res = await fetch('/api/settings/users')
      const json = await res.json()
      return (json.data ?? []).filter((u: { role: string; status: string }) =>
        ['SELLER', 'TECHNICIAN', 'ADMINISTRATIVO', 'ADMIN', 'SUPER_ADMIN'].includes(u.role) && u.status === 'ACTIVE')
    },
    enabled: isAdmin,
    staleTime: 5 * 60 * 1000,
  })

  const { data, isLoading, error } = useQuery<CotizacionDetail>({
    queryKey: ['cotizacion', id],
    queryFn:  async () => {
      const res = await fetch(`/api/cotizaciones/${id}`)
      if (!res.ok) throw new Error('No encontrado')
      return (await res.json()).data
    },
  })

  // Sólo se pide si la cotización está en USD — para la leyenda "TC BNA
  // Vendedor" obligatoria en el PDF (pedido de Abba). `isFetched` (no sólo
  // `data`) es clave: sin esto, si dolarapi tarda o falla, el PDF se
  // terminaba dibujando SIN la leyenda y sin ningún aviso — justo lo que
  // esta leyenda tenía que evitar. Ahora se espera a que la consulta
  // termine (éxito o error) antes de armar el PDF, y si falla se dibuja
  // igual con un aviso en vez de desaparecer en silencio.
  const { data: rateData, isFetched: rateFetched } = useQuery({
    queryKey: ['exchange-rate'],
    queryFn: async () => {
      const r = await fetch('/api/exchange-rate')
      if (!r.ok) return null
      return (await r.json()).data as { venta: number } | null
    },
    enabled: data?.currency === 'USD',
    staleTime: 30 * 60_000,
    retry: 2,
  })
  const rateReady = data?.currency !== 'USD' || rateFetched

  const totals = data
    ? computeQuoteTotals(data.items, data.discount ?? 0, data.ivaDiscriminado === true, data.medioPagoPct ?? 0)
    : null

  // Build PDF when data loads — espera a que el tipo de cambio haya
  // terminado de resolverse (éxito o error) si la cotización es en USD,
  // para no dibujar el PDF sin la leyenda por una carrera con el fetch.
  useEffect(() => {
    if (!data || !rateReady) return
    let cancelled = false

    const build = async () => {
      const { jsPDF } = await import('jspdf')
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
      const pw = 210, mg = 20, cw = pw - mg * 2

      const hex = (data.primaryColor || '#6366f1').replace('#', '')
      const pr  = parseInt(hex.slice(0, 2), 16)
      const pg  = parseInt(hex.slice(2, 4), 16)
      const pb  = parseInt(hex.slice(4, 6), 16)

      // Load logo (rasterized to PNG via canvas so any source format renders correctly)
      const logo = await loadLogoForPdf(data.logoUrl)
      if (cancelled) return

      const createdAt = new Date(data.createdAt)
      const headerH = drawPdfHeader(doc, {
        pw, mg, pr, pg, pb, logo,
        orgName:   data.orgName,
        kicker:    'Presupuesto',
        dateLabel: createdAt.toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' }),
      })

      let y = headerH + 12
      doc.setTextColor(148, 163, 184); doc.setFontSize(8)
      doc.text(`REF: ${data.ref}`, mg, y); y += 10

      doc.setTextColor(30, 41, 59); doc.setFont('helvetica', 'bold'); doc.setFontSize(11)
      doc.text(`Estimado/a ${data.recipientName}:`, mg, y); y += 7
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(100, 116, 139)
      doc.text('A continuación encontrará el detalle de los servicios cotizados.', mg, y); y += 12

      y = drawValidityNote(doc, { mg, cw, y, pr, pg, pb, validityDays: data.validityDays ?? 30, fromDate: createdAt })
      if (data.currency === 'USD') {
        y = drawTcLegend(doc, { mg, cw, y, rate: rateData?.venta ?? null })
      }

      // Table header
      const tableStartY = y
      doc.setFillColor(pr, pg, pb)
      doc.roundedRect(mg, y, cw, 8.5, 3, 3, 'F')
      doc.rect(mg, y + 4, cw, 4.5, 'F') // quita el redondeo inferior de la cabecera
      
      // Público (pedido de Abba): nunca precio por ítem — sólo lista qué
      // incluye la cotización, el Total Final va únicamente en el pie
      // (drawQuoteTotalsBox con simple:true). Gremio mantiene el desglose.
      const showLinePrices = data.priceMode !== 'PUBLICO'

      doc.setTextColor(255, 255, 255); doc.setFontSize(7.5); doc.setFont('helvetica', 'bold')
      doc.text('ÍTEM',     mg + 3,        y + 5.8)
      doc.text('TIPO',     mg + cw * 0.54, y + 5.8, { align: 'center' })
      doc.text('CANT.',    mg + cw * 0.72, y + 5.8, { align: 'center' })
      if (showLinePrices) doc.text('TOTAL', mg + cw - 3, y + 5.8, { align: 'right' })
      y += 8.5

      data.items.forEach((item: any, idx: number) => {
        if (idx > 0) {
          doc.setDrawColor(226, 232, 240); doc.line(mg, y, mg + cw, y)
        }
        
        const isProduct = item.type === 'PRODUCT'
        const kitComps = isProduct && item.isKit ? (item.kitComponents ?? []) : []
        const incluyeStr = kitComps.length
          ? 'Incluye: ' + kitComps.map((c: any) => `${c.quantity}× ${c.component?.name || c.serviceComponent?.name || 'Componente'}`).join(', ')
          : ''
        // Pedido de Abba: la ficha técnica cruda del proveedor (specs largas
        // copiadas del datasheet) no va en el presupuesto — sólo el título.
        // "Incluye:" de los kits sí se mantiene, es otra cosa.
        const itemDesc = ''
        const itemSku = isProduct ? (item.sku || item.mpn) : null
        const nameStr = sanitizePdfText(itemSku ? `[${itemSku}] ${item.name}` : item.name)

        doc.setFont('helvetica', 'normal'); doc.setFontSize(9)
        const nameLines: string[] = doc.splitTextToSize(nameStr, cw * 0.42)
        doc.setFontSize(7.5)
        const extraLines: string[] = []
        if (itemDesc) extraLines.push(...doc.splitTextToSize(itemDesc, cw * 0.42))
        if (incluyeStr) extraLines.push(...doc.splitTextToSize(sanitizePdfText(incluyeStr), cw * 0.42))

        const rowH = 4 + (nameLines.length * 4) + (extraLines.length ? extraLines.length * 3.2 + 1 : 0) + 4

        const lineTotal = item.price * item.quantity
        const priceStr  = formatMoneyExact(lineTotal, item.currency) + sufijoPeriodoPdf(item.type, item.billingCycle)
        const cantStr   = cantidadPdf(item.type, item.quantity, item.billingCycle, item.unit)

        // Draw Name
        doc.setTextColor(30, 41, 59); doc.setFontSize(9); doc.setFont('helvetica', 'bold')
        let textY = y + 7.5
        nameLines.forEach(line => {
          doc.text(line, mg + 3, textY)
          textY += 4
        })

        // Draw Extra (Description / Kit)
        if (extraLines.length) {
          doc.setTextColor(100, 116, 139); doc.setFontSize(7.5); doc.setFont('helvetica', 'italic')
          textY -= 1
          extraLines.forEach(line => {
            doc.text(line, mg + 3, textY)
            textY += 3.2
          })
        }

        // Draw Type Badge
        const badgeLabel = item.type === 'SERVICE' ? 'SERVICIO' : (kitComps.length ? 'KIT' : 'PRODUCTO')
        doc.setFontSize(7); doc.setFont('helvetica', 'bold')
        const badgeW = doc.getTextWidth(badgeLabel) + 6
        const badgeCx = mg + cw * 0.54
        doc.setFillColor(item.type === 'SERVICE' ? pr : 245, item.type === 'SERVICE' ? pg : 158, item.type === 'SERVICE' ? pb : 11)
        doc.roundedRect(badgeCx - badgeW / 2, y + 3, badgeW, 5, 1, 1, 'F')
        doc.setTextColor(255, 255, 255)
        doc.text(badgeLabel, badgeCx, y + 6.8, { align: 'center' })

        // Draw Quantity & Total
        doc.setTextColor(100, 116, 139); doc.setFontSize(8); doc.setFont('helvetica', 'normal')
        doc.text(cantStr, mg + cw * 0.72, y + 7.5, { align: 'center' })
        if (showLinePrices) {
          doc.setTextColor(30, 41, 59); doc.setFont('helvetica', 'bold'); doc.setFontSize(9)
          doc.text(priceStr, mg + cw - 3, y + 7.5, { align: 'right' })
        }

        y += rowH
      })

      // Borde redondeado alrededor de toda la tabla
      doc.setDrawColor(226, 232, 240)
      doc.roundedRect(mg, tableStartY, cw, y - tableStartY, 3, 3, 'S')

      // Totales — subtotal, descuento, IVA por alícuota, TOTAL.
      y += 2
      doc.setDrawColor(226, 232, 240); doc.line(mg, y, mg + cw, y); y += 6
      const tt = computeQuoteTotals(data.items, data.discount ?? 0, data.ivaDiscriminado === true, data.medioPagoPct ?? 0)
      const boxW = 78
      y = drawQuoteTotalsBox(doc, { x: mg + cw - boxW, y, w: boxW, totals: tt, currency: data.currency, pr, pg, pb, simple: data.priceMode === 'PUBLICO' })

      // Notes
      if (data.notes) {
        y = drawNotesBox(doc, { mg, cw, y, pr, pg, pb, notes: data.notes, maxY: 297 - 18 })
      }

      // Notice
      y += 6
      doc.setDrawColor(226, 232, 240); doc.line(mg, y, mg + cw, y); y += 6
      doc.setTextColor(148, 163, 184); doc.setFontSize(8); doc.setFont('helvetica', 'normal')
      doc.text(`Presupuesto preparado por ${data.agentName} · ${data.orgName}`, mg, y); y += 5
      doc.text('Este presupuesto es de carácter informativo y no constituye un contrato.', mg, y); y += 10

      // Footer
      drawBrandedFooter(doc, { pw, mg, y, pr, pg, pb, leftText: data.orgName })

      if (cancelled) return
      setPdfBlobUrl(doc.output('bloburl') as unknown as string)
      setPdfBase64(doc.output('datauristring') as unknown as string)
    }

    build().catch(console.error)
    return () => { cancelled = true }
  }, [data, rateData, rateReady])

  // Cleanup blob URL
  useEffect(() => {
    return () => { if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl) }
  }, [pdfBlobUrl])

  const downloadPdf = () => {
    if (!pdfBlobUrl || !data) return
    const a = document.createElement('a')
    a.href     = pdfBlobUrl
    a.download = `${data.ref}.pdf`
    a.click()
  }

  const sendByEmail = async () => {
    if (!pdfBase64 || !data) return
    setSendingMail(true)
    try {
      const res  = await fetch('/api/cotizador/enviar-mail', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ cotizacionId: data.id, pdfBase64 }),
      })
      const json = await res.json()
      if (!res.ok) { toast.error(json.error ?? 'Error al enviar'); return }
      toast.success(`Email enviado a ${data.recipientEmail}`)
      qc.invalidateQueries({ queryKey: ['cotizacion', id] })
      qc.invalidateQueries({ queryKey: ['cotizaciones'] })
    } catch {
      toast.error('Error de conexión')
    } finally {
      setSendingMail(false)
    }
  }

  const emitirFactura = async () => {
    setFacturando(true)
    try {
      const res = await fetch(`/api/cotizaciones/${id}/emitir-factura`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      const json = await res.json()
      if (!res.ok) { toast.error(json.error ?? 'Error'); return }
      toast.success(`Factura ${json.data.numeroInterno} emitida`)
      qc.invalidateQueries({ queryKey: ['cotizacion', id] })
      qc.invalidateQueries({ queryKey: ['cotizaciones'] })
      if (data?.empresa?.id) {
        qc.invalidateQueries({ queryKey: ['cotizaciones-empresa', data.empresa.id] })
        qc.invalidateQueries({ queryKey: ['empresa', data.empresa.id] })
      }
      qc.invalidateQueries({ queryKey: ['invoices'] })
    } catch {
      toast.error('Error de conexión')
    } finally {
      setFacturando(false)
    }
  }

  const prepararMateriales = async () => {
    setPreparando(true)
    try {
      const res = await fetch(`/api/cotizaciones/${id}/preparar-materiales`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok) { toast.error(json.error ?? 'Error'); return }
      toast.success('Material preparado — stock reservado. Revisá y confirmá la entrega.')
      qc.invalidateQueries({ queryKey: ['cotizacion', id] })
      router.push(`/entregas?id=${json.data.entregaId}`)
    } catch {
      toast.error('Error de conexión')
    } finally {
      setPreparando(false)
    }
  }

  // Duplicar manda al Cotizador con el carrito precargado (en vez de crear
  // directo una copia guardada) — pedido de Abba: la pantalla de acá es
  // sólo de ver/cambiar estado, no se pueden tocar los ítems. Así el
  // vendedor corrige lo que esté mal (precio, ítem equivocado, etc.) antes
  // de generar la cotización nueva. Nunca toca esta cotización original.
  const handleDuplicate = () => {
    setDuplicating(true)
    router.push(`/cotizador?duplicarDe=${id}`)
  }

  const handleConvertCurrency = async (to: 'ARS' | 'USD') => {
    setConvertingCurrency(true)
    try {
      const res = await fetch(`/api/cotizaciones/${id}/cambiar-moneda`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to }),
      })
      const json = await res.json()
      if (!res.ok) { toast.error(json.error ?? 'No se pudo convertir'); return }
      toast.success(`Convertida a ${to} (TC ${json.data.rateUsed})`)
      qc.invalidateQueries({ queryKey: ['cotizacion', id] })
    } catch {
      toast.error('Error de conexión')
    } finally {
      setConvertingCurrency(false)
    }
  }

  const handleMarcarCliente = async () => {
    setMarkingCliente(true)
    try {
      const res = await fetch(`/api/cotizaciones/${id}/marcar-cliente`, { method: 'POST' })
      const json = await res.json()
      if (!res.ok) { toast.error(json.error ?? 'No se pudo marcar como cliente'); return }
      toast.success(`${json.cliente.nombre} quedó marcado como cliente.`)
      qc.invalidateQueries({ queryKey: ['cotizacion', id] })
      qc.invalidateQueries({ queryKey: ['empresas-clientes'] })
    } catch {
      toast.error('Error de conexión')
    } finally {
      setMarkingCliente(false)
    }
  }

  const startEditItems = () => {
    if (!data) return
    setItemDrafts(Object.fromEntries(data.items.map((it, idx) => [
      idx,
      { notes: it.itemNotes ?? '', serials: (it.serialNumbers ?? []).join(', ') },
    ])))
    setEditingItems(true)
  }

  const saveItems = async () => {
    if (!data) return
    setSavingItems(true)
    try {
      const items = data.items.map((_, idx) => ({
        itemNotes: itemDrafts[idx]?.notes ?? '',
        serialNumbers: (itemDrafts[idx]?.serials ?? '').split(/[,\n]/).map(s => s.trim()).filter(Boolean),
      }))
      const res = await fetch(`/api/cotizaciones/${id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      })
      const json = await res.json()
      if (!res.ok) { toast.error(json.error ?? 'Error al guardar'); return }
      toast.success('Notas y números de serie guardados')
      setEditingItems(false)
      qc.invalidateQueries({ queryKey: ['cotizacion', id] })
    } catch {
      toast.error('Error de conexión')
    } finally {
      setSavingItems(false)
    }
  }

  const updateStatus = async (status: string) => {
    if (!data) return
    setUpdatingStatus(true)
    try {
      const res = await fetch(`/api/cotizaciones/${id}`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ status, ...(isAdmin && sellerId && { sellerId }) }),
      })
      if (!res.ok) { toast.error('Error al actualizar'); return }
      toast.success(isAdmin && sellerId ? 'Estado actualizado y venta reasignada' : 'Estado actualizado')
      setSellerId('')
      qc.invalidateQueries({ queryKey: ['cotizacion', id] })
      qc.invalidateQueries({ queryKey: ['cotizaciones'] })
      if (data.empresa?.id) {
        qc.invalidateQueries({ queryKey: ['cotizaciones-empresa', data.empresa.id] })
        qc.invalidateQueries({ queryKey: ['empresa', data.empresa.id] })
      }
      qc.invalidateQueries({ queryKey: ['deals'] })
    } catch {
      toast.error('Error de conexión')
    } finally {
      setUpdatingStatus(false)
    }
  }

  const buildWhatsApp = () => {
    if (!data) return '#'
    let t = `*Presupuesto de Servicios · ${data.ref}*\n\n`
    t += `Hola ${data.recipientName},\n\nTe comparto el detalle:\n\n`
    data.items.forEach(i => {
      const lt = i.price * i.quantity
      const per = i.type === 'PRODUCT' ? (i.unit || 'unidad') : (BILLING_LABELS[i.billingCycle] ?? 'mes')
      t += `• ${i.name}${i.quantity > 1 ? ` ×${i.quantity}` : ''} — ${formatMoneyExact(lt, i.currency)}/${per}\n`
    })
    const tt = computeQuoteTotals(data.items, data.discount ?? 0, data.ivaDiscriminado === true, data.medioPagoPct ?? 0)
    t += `\nSubtotal (neto): ${formatMoneyExact(tt.neto, data.currency)}`
    if (tt.medioPagoPct !== 0) t += `\n${medioPagoLabel(tt.medioPagoPct)}: ${tt.medioPagoPct > 0 ? '+' : '-'}${formatMoneyExact(Math.abs(tt.medioPagoMonto), data.currency)}`
    if (tt.descuentoMonto > 0) t += `\nDescuento (${tt.descuentoPct}%): -${formatMoneyExact(tt.descuentoMonto, data.currency)}`
    if (tt.discriminado) for (const b of tt.iva) t += `\nIVA ${String(b.pct).replace('.', ',')}%: ${formatMoneyExact(b.monto, data.currency)}`
    t += `\n*Total${tt.discriminado ? ' (IVA incl.)' : ''}: ${formatMoneyExact(tt.total, data.currency)}*`
    if (data.notes) t += `\n\n📝 ${data.notes}`
    t += `\n\nCualquier consulta, estamos a disposición.`
    return `https://wa.me/?text=${encodeURIComponent(t)}`
  }

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-40 rounded-xl animate-pulse" style={{ background: 'var(--color-border)' }} />
        <div className="h-[520px] rounded-2xl animate-pulse" style={{ background: 'var(--color-border)' }} />
      </div>
    )
  }

  if (error || !data) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-3">
        <FileText size={32} className="opacity-30" style={{ color: 'var(--color-text-muted)' }} />
        <p style={{ color: 'var(--color-text-muted)' }}>Cotización no encontrada</p>
        <Button variant="outline" onClick={() => router.push('/cotizaciones')}>
          <ArrowLeft size={14} /> Volver
        </Button>
      </div>
    )
  }

  const statusCfg = STATUS_CONFIG[data.status as keyof typeof STATUS_CONFIG] ?? STATUS_CONFIG.GUARDADA
  const date = new Date(data.createdAt).toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' })

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button onClick={() => router.push('/cotizaciones')}
            className="p-2 rounded-xl hover:bg-[var(--color-surface-raised)] transition-colors"
            style={{ color: 'var(--color-text-muted)' }}>
            <ArrowLeft size={18} />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold font-mono" style={{ color: 'var(--color-primary)' }}>{data.ref}</h1>
              <span className={`inline-flex items-center gap-1 text-xs font-medium ${statusCfg.color}`}>
                {statusCfg.icon}{statusCfg.label}
              </span>
            </div>
            <p className="text-sm flex items-center gap-1 flex-wrap" style={{ color: 'var(--color-text-muted)' }}>
              {data.empresa?.id && data.empresa?.name ? (
                <>
                  <Link
                    href={`/empresas/${data.empresa.id}`}
                    className="inline-flex items-center gap-1 font-medium hover:underline"
                    style={{ color: 'var(--color-primary)' }}
                  >
                    <Building2 size={11} />{data.empresa.name}
                  </Link>
                  <span>·</span>
                </>
              ) : null}
              <span>{data.recipientName} · {date}</span>
            </p>
          </div>
        </div>

        {/* Status changer */}
        <div className="flex items-center gap-2 flex-wrap">
          {isAdmin && (orgSellers?.length ?? 0) > 0 && (
            <div className="w-44">
              <Select
                value={sellerId}
                onChange={e => setSellerId(e.target.value)}
                options={[
                  { value: '', label: data.user ? `Vendedor: ${data.user.name}` : 'Vendedor: —' },
                  ...(orgSellers ?? [])
                    .filter(s => s.id !== data.user?.id)
                    .map(s => ({ value: s.id, label: `Reasignar a ${s.name}` })),
                ]}
              />
            </div>
          )}
          <Button variant="outline" size="sm" onClick={handleDuplicate} loading={duplicating} leftIcon={<Copy size={13} />}>
            Duplicar
          </Button>
          <Button
            variant="outline" size="sm" loading={convertingCurrency}
            onClick={() => handleConvertCurrency(data.currency === 'USD' ? 'ARS' : 'USD')}
            leftIcon={<Repeat size={13} />}
          >
            Pasar a {data.currency === 'USD' ? 'ARS' : 'USD'}
          </Button>
          {!data.facturaEmitida && (
            <Button variant="outline" size="sm" onClick={() => setAsignarOpen(true)} leftIcon={<Building2 size={13} />}>
              {data.empresa?.id ? 'Cambiar cliente' : 'Asignar cliente'}
            </Button>
          )}
          {!data.empresa?.isCliente && (
            <Button variant="outline" size="sm" onClick={handleMarcarCliente} loading={markingCliente} leftIcon={<CheckCircle2 size={13} />}>
              Marcar como cliente
            </Button>
          )}
          {data.status === 'ACEPTADA' && data.empresa?.id && !data.facturaEmitida && canFacturar && (
            <Button size="sm" onClick={emitirFactura} loading={facturando} leftIcon={<Receipt size={13} />}>
              Emitir factura
            </Button>
          )}
          {data.facturaEmitida && canFacturar && (
            <Button variant="outline" size="sm" onClick={() => router.push('/facturas')} leftIcon={<Receipt size={13} />}>
              {data.facturaEmitida.numeroInterno ?? 'Ver factura'}
            </Button>
          )}
          {Object.entries(STATUS_CONFIG).map(([key, cfg]) => (
            <button key={key}
              disabled={updatingStatus || data.status === key}
              onClick={() => updateStatus(key)}
              className={`flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-medium transition-all border ${
                data.status === key
                  ? 'border-[var(--color-primary)] bg-[var(--color-primary)]/10 text-[var(--color-primary)]'
                  : 'border-[var(--color-border)] text-[var(--color-text-muted)] hover:border-[var(--color-border-strong)]'
              }`}>
              {cfg.icon}{cfg.label}
            </button>
          ))}
        </div>
      </div>

      {/* Info strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { icon: <Building2 size={14} />, label: 'Empresa',      value: data.empresa?.name ?? '—' },
          { icon: <DollarSign size={14} />, label: totals?.discriminado ? 'Total (IVA incl.)' : 'Total', value: formatMoneyExact(totals?.total ?? data.finalTotal ?? data.total, data.currency) },
          { icon: <Calendar size={14} />,   label: 'Fecha',       value: date },
          { icon: <Mail size={14} />,       label: 'Destinatario',value: data.recipientEmail },
          { icon: <User size={14} />,       label: 'Vendedor',    value: data.user?.name ?? '—' },
          // Sólo si de verdad se aplicó algo — una cotización vieja o de una
          // organización que no usa esto (medioPagoPct=0) no suma una
          // tarjeta vacía/confusa.
          ...(data.medioPagoPct ? [{
            icon: <CreditCard size={14} />,
            label: 'Medio de pago',
            value: medioPagoLabel(data.medioPagoPct),
          }] : []),
        ].map(item => (
          <div key={item.label} className="surface rounded-xl p-3">
            <p className="flex items-center gap-1 text-xs mb-1" style={{ color: 'var(--color-text-muted)' }}>
              {item.icon}{item.label}
            </p>
            <p className="text-sm font-semibold truncate" style={{ color: 'var(--color-text)' }}>{item.value}</p>
          </div>
        ))}
      </div>

      {/* Ítems — notas y N° de serie (respaldo de garantía) */}
      <div className="surface rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <p className="flex items-center gap-1.5 text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
            <Tag size={14} /> Notas y N° de serie por ítem
          </p>
          {editingItems ? (
            <div className="flex items-center gap-2">
              <Button size="sm" onClick={saveItems} loading={savingItems} leftIcon={<Save size={13} />}>Guardar</Button>
              <button onClick={() => setEditingItems(false)} className="text-xs px-2" style={{ color: 'var(--color-text-muted)' }}>Cancelar</button>
            </div>
          ) : (
            <button onClick={startEditItems} className="flex items-center gap-1 text-xs px-2 py-1 rounded-lg hover:opacity-70" style={{ color: 'var(--color-text-subtle)' }}>
              <Pencil size={11} /> Editar
            </button>
          )}
        </div>
        <div className="space-y-2">
          {data.items.map((it, idx) => (
            <div key={idx} className="rounded-xl p-3" style={{ border: '1px solid var(--color-border)' }}>
              <p className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>
                {it.sku ? `[${it.sku}] ` : ''}{it.name} <span className="text-xs font-normal" style={{ color: 'var(--color-text-subtle)' }}>× {it.quantity}</span>
              </p>
              {editingItems ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                  <div>
                    <label className="block text-[11px] mb-1" style={{ color: 'var(--color-text-subtle)' }}>N° de serie (separados por coma)</label>
                    <input
                      value={itemDrafts[idx]?.serials ?? ''}
                      onChange={(e) => setItemDrafts(d => ({ ...d, [idx]: { ...d[idx], notes: d[idx]?.notes ?? '', serials: e.target.value } }))}
                      placeholder="Ej: SN12345, SN12346"
                      className="w-full rounded-lg px-2 py-1.5 text-sm outline-none"
                      style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] mb-1" style={{ color: 'var(--color-text-subtle)' }}>Observaciones</label>
                    <input
                      value={itemDrafts[idx]?.notes ?? ''}
                      onChange={(e) => setItemDrafts(d => ({ ...d, [idx]: { ...d[idx], serials: d[idx]?.serials ?? '', notes: e.target.value } }))}
                      className="w-full rounded-lg px-2 py-1.5 text-sm outline-none"
                      style={{ background: 'var(--color-surface-raised)', border: '1px solid var(--color-border)', color: 'var(--color-text)' }}
                    />
                  </div>
                </div>
              ) : (
                ((it.serialNumbers?.length ?? 0) > 0 || it.itemNotes) && (
                  <div className="mt-1.5 space-y-0.5">
                    {(it.serialNumbers?.length ?? 0) > 0 && (
                      <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>N° de serie: {it.serialNumbers!.join(', ')}</p>
                    )}
                    {it.itemNotes && <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>{it.itemNotes}</p>}
                  </div>
                )
              )}
            </div>
          ))}
        </div>
      </div>

      {/* PDF preview */}
      <div className="rounded-2xl overflow-hidden" style={{ border: '1px solid var(--color-border)', height: '520px' }}>
        {pdfBlobUrl ? (
          <iframe src={pdfBlobUrl} title="Vista previa del presupuesto" className="w-full h-full" style={{ border: 'none' }} />
        ) : (
          <div className="w-full h-full flex items-center justify-center gap-2" style={{ color: 'var(--color-text-muted)' }}>
            <div className="w-5 h-5 border-2 rounded-full animate-spin" style={{ borderColor: 'var(--color-border)', borderTopColor: 'var(--color-primary)' }} />
            Generando vista previa...
          </div>
        )}
      </div>

      {/* Action buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button onClick={downloadPdf} disabled={!pdfBlobUrl}
          className="flex items-center gap-3 px-4 py-4 rounded-2xl border transition-all hover:border-[var(--color-primary)] hover:bg-[var(--color-primary)]/5 disabled:opacity-40"
          style={{ border: '1px solid var(--color-border)', background: 'var(--color-surface)' }}>
          <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: 'var(--color-primary)' }}>
            <Download size={18} className="text-white" />
          </div>
          <div className="text-left">
            <p className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>Descargar PDF</p>
            <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>{data.ref}.pdf</p>
          </div>
        </button>

        <button
          onClick={sendByEmail}
          disabled={sendingMail || !pdfBase64 || !data.smtpConfigured}
          className="flex items-center gap-3 px-4 py-4 rounded-2xl border transition-all hover:border-[#6366f1] hover:bg-[#6366f1]/5 disabled:opacity-40"
          style={{ border: '1px solid var(--color-border)', background: 'var(--color-surface)' }}>
          <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: '#6366f1' }}>
            <Mail size={18} className="text-white" />
          </div>
          <div className="text-left">
            <p className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>
              {sendingMail ? 'Enviando...' : data.smtpConfigured ? 'Reenviar por mail' : 'Email no configurado'}
            </p>
            <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
              {data.smtpConfigured ? `A ${data.recipientEmail}` : 'Configurá SMTP en Ajustes'}
            </p>
          </div>
        </button>

        <a href={buildWhatsApp()} target="_blank" rel="noopener noreferrer"
          className="flex items-center gap-3 px-4 py-4 rounded-2xl border transition-all hover:border-[#25D366] hover:bg-[#25D366]/5"
          style={{ border: '1px solid var(--color-border)', background: 'var(--color-surface)' }}>
          <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: '#25D366' }}>
            <MessageCircle size={18} className="text-white" />
          </div>
          <div className="text-left">
            <p className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>Enviar por WhatsApp</p>
            <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>Con resumen y totales</p>
          </div>
        </a>
      </div>

      {/* Preparar materiales — sólo con la cotización aceptada y productos físicos */}
      {data.status === 'ACEPTADA' && data.items.some(it => it.type === 'PRODUCT' && it.productId) && (
        <div className="rounded-2xl p-4 flex items-center justify-between gap-3 flex-wrap"
          style={{ border: '1px solid var(--color-border)', background: 'var(--color-surface-raised)' }}>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: 'rgba(16,185,129,0.12)' }}>
              <PackageCheck size={18} style={{ color: '#10b981' }} />
            </div>
            <div>
              <p className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>Materiales de esta cotización</p>
              <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                {data.entregaGenerada
                  ? 'Ya se preparó el material — buscá el remito en Entregas.'
                  : 'Generá el remito interno con los productos (los KITs se abren a sus componentes) y reservá el stock.'}
              </p>
            </div>
          </div>
          {data.entregaGenerada ? (
            <Button variant="outline" onClick={() => router.push('/entregas')}>Ver en Entregas</Button>
          ) : (
            <Button onClick={prepararMateriales} loading={preparando} leftIcon={<PackageCheck size={15} />}>
              Preparar materiales
            </Button>
          )}
        </div>
      )}

      {/* Sin cliente — no se puede facturar hasta asignarlo */}
      {!data.empresa?.id && (
        <div className="rounded-2xl p-4 flex items-center justify-between gap-3 flex-wrap"
          style={{ border: '1px solid rgba(245,158,11,0.35)', background: 'rgba(245,158,11,0.08)' }}>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: 'rgba(245,158,11,0.15)' }}>
              <Building2 size={18} style={{ color: '#d97706' }} />
            </div>
            <div>
              <p className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>Falta asignar el cliente</p>
              <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                Para confirmar y emitir la factura (y cobrarla en una o varias partes), la cotización tiene que estar a nombre de una empresa.
              </p>
            </div>
          </div>
          <Button variant="outline" onClick={() => setAsignarOpen(true)} leftIcon={<Building2 size={15} />}>
            Asignar cliente
          </Button>
        </div>
      )}
      {asignarOpen && (
        <AsignarClienteModal
          cotizacionId={id}
          sugerido={data.recipientName ?? ''}
          onClose={() => setAsignarOpen(false)}
          onDone={() => {
            setAsignarOpen(false)
            qc.invalidateQueries({ queryKey: ['cotizacion', id] })
            qc.invalidateQueries({ queryKey: ['cotizaciones'] })
          }}
        />
      )}

      {/* Confirmar / Emitir factura — siempre visible con cliente asignado */}
      {data.empresa?.id && (
        <div className="rounded-2xl p-4 flex items-center justify-between gap-3 flex-wrap"
          style={{ border: '1px solid var(--color-border)', background: 'var(--color-surface-raised)' }}>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0" style={{ background: 'rgba(99,102,241,0.12)' }}>
              <DollarSign size={18} style={{ color: 'var(--color-primary)' }} />
            </div>
            <div>
              <p className="text-sm font-semibold" style={{ color: 'var(--color-text)' }}>Facturar esta venta</p>
              <p className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                {data.facturaEmitida
                  ? `Ya se emitió la factura ${data.facturaEmitida.numeroInterno ?? ''}.`
                  : data.status !== 'ACEPTADA'
                    ? 'Primero confirmá la cotización (pasa a Aceptada) para habilitar la emisión de la factura.'
                    : !canFacturar
                      ? 'Cotización confirmada — Administración ya puede emitir la factura.'
                      : data.currency === 'USD'
                        ? 'Genera la factura en ARS al TC BNA vendedor del día (registro interno, sin CAE de AFIP).'
                        : 'Genera la factura (registro + numeración interna, sin CAE de AFIP) con las líneas y el total.'}
              </p>
              {canFacturar && !data.facturaEmitida && (
                <p className="text-xs mt-1" style={{ color: 'var(--color-text-subtle)' }}>
                  ¿Lo paga en partes? Emití la factura completa y en Facturación usá “Registrar pago” con el monto de cada parte — lo que falta queda en la cuenta corriente del cliente.
                </p>
              )}
            </div>
          </div>
          {data.facturaEmitida ? (
            canFacturar ? (
              <Button variant="outline" onClick={() => router.push('/facturas')}>Ver en Facturación</Button>
            ) : null
          ) : data.status !== 'ACEPTADA' ? (
            <Button onClick={() => updateStatus('ACEPTADA')} loading={updatingStatus} leftIcon={<CheckCircle2 size={15} />}>
              Confirmar cotización
            </Button>
          ) : canFacturar ? (
            <Button onClick={emitirFactura} loading={facturando} leftIcon={<DollarSign size={15} />}>
              Emitir factura
            </Button>
          ) : null}
        </div>
      )}
    </div>
  )
}
