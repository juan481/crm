import { computeQuoteTotals, sanitizeIvaPct, DEFAULT_IVA_PCT } from '@/lib/quote-totals'
import { drawPdfHeader, drawQuoteTotalsBox, drawValidityNote, drawNotesBox, drawBrandedFooter } from '@/lib/pdf-branding'
import { sanitizePdfText } from '@/lib/pdf-text'
import type { GremioCotizacionLine } from '@/app/api/gremio/cotizaciones/route'

export interface GremioQuoteForOutput {
  number: number
  createdAt: string
  emisorNombre: string
  emisorEmail?: string | null
  primaryColor?: string | null
  clienteNombre: string
  clienteContacto?: string | null
  clienteTelefono?: string | null
  clienteEmail?: string | null
  clienteLocalidad?: string | null
  items: GremioCotizacionLine[]
  ivaDiscriminado: boolean
  currency: string
  validityDays: number
  notes?: string | null
}

function hexToRgb(hex: string | null | undefined): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? '').trim())
  if (!m) return [15, 23, 42]
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function fmtMoney(n: number, currency: string): string {
  try {
    return new Intl.NumberFormat('es-AR', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(n)
  } catch {
    return `${currency} ${n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  }
}

/**
 * Genera y descarga el PDF del presupuesto para el CLIENTE FINAL del técnico.
 * Nunca incluye `precioGremio`, `totalCostoGremio`, ahorro mayorista ni la
 * palabra "Gremio": sólo figuran los precios cotizados al cliente (`unitPrice`)
 * y los datos del técnico como emisor del presupuesto.
 */
export async function downloadGremioQuotePdf(q: GremioQuoteForOutput): Promise<void> {
  const { jsPDF } = await import('jspdf')
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const pw = 210
  const ph = 297
  const mg = 16
  const cw = pw - mg * 2
  const [pr, pg, pb] = hexToRgb(q.primaryColor)
  const created = new Date(q.createdAt)
  const dateLabel = created.toLocaleDateString('es-AR', { day: '2-digit', month: 'long', year: 'numeric' })
  const ref = `COT-${String(q.number).padStart(4, '0')}`

  let y = drawPdfHeader(doc, {
    pw,
    mg,
    pr,
    pg,
    pb,
    orgName: sanitizePdfText(q.emisorNombre) || 'Presupuesto Técnico',
    logo: null,
    kicker: 'PRESUPUESTO',
    dateLabel,
  })

  // Tarjeta destinatario + emisor
  doc.setFillColor(248, 250, 252)
  doc.roundedRect(mg, y, cw, 26, 2, 2, 'F')

  doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(100, 116, 139)
  doc.text('CLIENTE', mg + 4, y + 6)
  doc.text('REFERENCIA', pw - mg - 4, y + 6, { align: 'right' })

  doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(30, 41, 59)
  doc.text(sanitizePdfText(q.clienteNombre), mg + 4, y + 12)
  doc.setFontSize(10); doc.setTextColor(pr, pg, pb)
  doc.text(ref, pw - mg - 4, y + 12, { align: 'right' })

  const subClient = [
    q.clienteContacto ? `Contacto: ${sanitizePdfText(q.clienteContacto)}` : null,
    q.clienteLocalidad ? sanitizePdfText(q.clienteLocalidad) : null,
    q.clienteTelefono ? `Tel: ${sanitizePdfText(q.clienteTelefono)}` : null,
    q.clienteEmail ? sanitizePdfText(q.clienteEmail) : null,
  ].filter(Boolean).join(' · ')

  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(100, 116, 139)
  if (subClient) {
    const wrapped = (doc.splitTextToSize(subClient, cw - 60) as string[])[0] ?? ''
    doc.text(wrapped, mg + 4, y + 18)
  }
  if (q.emisorEmail) {
    doc.text(sanitizePdfText(q.emisorEmail), pw - mg - 4, y + 18, { align: 'right' })
  }

  y += 32

  // Encabezado de tabla
  const colDescX = mg + 3
  const colQtyX = mg + cw - 62
  const colUnitX = mg + cw - 32
  const colSubX = mg + cw - 3

  const drawTableHead = (topY: number) => {
    doc.setFillColor(pr, pg, pb)
    doc.roundedRect(mg, topY, cw, 8, 1.5, 1.5, 'F')
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(255, 255, 255)
    doc.text('Descripción', colDescX, topY + 5.3)
    doc.text('Cant.', colQtyX, topY + 5.3, { align: 'center' })
    doc.text('Unitario', colUnitX, topY + 5.3, { align: 'right' })
    doc.text('Subtotal', colSubX, topY + 5.3, { align: 'right' })
    return topY + 11
  }

  y = drawTableHead(y)

  for (let idx = 0; idx < q.items.length; idx++) {
    const it = q.items[idx]
    const title = sanitizePdfText(it.name) + (it.sku ? ` (${sanitizePdfText(it.sku)})` : '')
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5)
    const descLines = doc.splitTextToSize(title, cw - 78) as string[]
    const rowH = Math.max(8, descLines.length * 4.2 + 3)

    if (y + rowH > ph - 55) {
      doc.addPage()
      y = drawTableHead(18)
    }

    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252)
      doc.rect(mg, y - 2.5, cw, rowH, 'F')
    }

    doc.setTextColor(30, 41, 59); doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5)
    doc.text(descLines, colDescX, y + 2)
    doc.text(String(it.quantity), colQtyX, y + 2, { align: 'center' })
    doc.text(fmtMoney(it.unitPrice, q.currency), colUnitX, y + 2, { align: 'right' })
    doc.setFont('helvetica', 'bold')
    doc.text(fmtMoney(it.unitPrice * it.quantity, q.currency), colSubX, y + 2, { align: 'right' })

    y += rowH
  }

  y += 4

  const totals = computeQuoteTotals(
    q.items.map((l) => ({
      price: l.unitPrice,
      quantity: l.quantity,
      ivaPct: l.ivaPct == null ? DEFAULT_IVA_PCT : sanitizeIvaPct(l.ivaPct),
    })),
    0,
    q.ivaDiscriminado,
  )

  if (y + 45 > ph - 25) {
    doc.addPage()
    y = 20
  }

  const boxW = 86
  y = drawQuoteTotalsBox(doc, {
    x: pw - mg - boxW,
    y,
    w: boxW,
    totals,
    currency: q.currency,
    pr,
    pg,
    pb,
    simple: !q.ivaDiscriminado,
  })

  if (y + 18 > ph - 22) {
    doc.addPage()
    y = 20
  }

  y = drawValidityNote(doc, {
    mg,
    cw,
    y,
    pr,
    pg,
    pb,
    validityDays: q.validityDays,
    fromDate: created,
  })

  if (q.notes && q.notes.trim()) {
    const cleanNotes = sanitizePdfText(q.notes)
    if (cleanNotes) {
      if (y + 22 > ph - 20) {
        doc.addPage()
        y = 20
      }
      drawNotesBox(doc, { mg, cw, y, pr, pg, pb, notes: cleanNotes, maxY: ph - 20 })
    }
  }

  drawBrandedFooter(doc, {
    pw,
    mg,
    y: ph - 14,
    leftText: `${sanitizePdfText(q.emisorNombre)} · ${ref}`,
    pr,
    pg,
    pb,
    brandLabel: `Presupuesto emitido el ${created.toLocaleDateString('es-AR')}`,
  })

  const safeClient = sanitizePdfText(q.clienteNombre).replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 36) || 'Cliente'
  doc.save(`Presupuesto_${ref}_${safeClient}.pdf`)
}

/**
 * Arma el mensaje listo para compartir por WhatsApp al cliente final (sólo
 * precios al cliente, nunca precios gremio).
 */
export function buildGremioQuoteWhatsappText(q: GremioQuoteForOutput): string {
  const ref = `COT-${String(q.number).padStart(4, '0')}`
  const totals = computeQuoteTotals(
    q.items.map((l) => ({
      price: l.unitPrice,
      quantity: l.quantity,
      ivaPct: l.ivaPct == null ? DEFAULT_IVA_PCT : sanitizeIvaPct(l.ivaPct),
    })),
    0,
    q.ivaDiscriminado,
  )

  const lines: string[] = [
    `Hola *${q.clienteContacto || q.clienteNombre}*, te comparto el presupuesto *${ref}*:`,
    '',
    ...q.items.map(
      (i) => `• ${i.quantity}x ${i.name} — *${fmtMoney(i.unitPrice * i.quantity, q.currency)}*`,
    ),
    '',
  ]

  if (q.ivaDiscriminado && totals.ivaTotal > 0) {
    lines.push(`Subtotal (neto): ${fmtMoney(totals.neto, q.currency)}`)
    lines.push(`IVA: ${fmtMoney(totals.ivaTotal, q.currency)}`)
    lines.push(`*Total (IVA incl.): ${fmtMoney(totals.total, q.currency)}*`)
  } else {
    lines.push(`*Total: ${fmtMoney(totals.total, q.currency)}*`)
  }

  lines.push(`Validez: ${q.validityDays} días.`)
  if (q.notes?.trim()) {
    lines.push('', `Notas: ${q.notes.trim()}`)
  }

  return lines.join('\n')
}
