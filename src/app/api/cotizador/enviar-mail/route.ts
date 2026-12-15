import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { roleHasModule } from '@/lib/module-access'
import { cotizacionScopeWhere } from '@/lib/cotizacion-access'
import { prisma } from '@/lib/db'
import { sendEmail, resolveOrgSmtpConfig } from '@/lib/email'
import { computeQuoteTotals, medioPagoLabel, type QuoteTotals } from '@/lib/quote-totals'
import { getOfficialUsdRate } from '@/lib/exchange-rate'
import type { QuoteItem } from '@/types'

export const dynamic = 'force-dynamic'

const BILLING_LABELS: Record<string, string> = {
  MONTHLY:  'mes',
  ANNUAL:   'año',
  ONE_TIME: 'único',
}

// El cliente pidió que no se redondee a entero: 2 decimales siempre, hasta 4
// para ítems fraccionados baratos (ej. cable por metro a $0,45).
function formatMoney(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat('es-AR', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(amount)
  } catch {
    return `${currency || '?'} ${new Intl.NumberFormat('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(amount)}`
  }
}

function buildQuoteHtml(opts: {
  orgName: string; primaryColor: string; recipientName: string
  items: QuoteItem[]; totals: QuoteTotals; currency: string
  notes?: string; quoteRef: string; agentName: string
  // Leyenda obligatoria en cotizaciones USD (pedido de Abba) — el
  // integrador necesita el TC del día para calcular el equivalente en $.
  tcRate?: number | null
  // Público (pedido de Abba): nunca precio por ítem — este es el CUERPO del
  // mail que recibe el cliente, más importante de blindar que el PDF
  // adjunto. Oculta la columna "Precio", el subtotal y el IVA discriminado;
  // deja sólo el Total Final. Gremio mantiene el desglose de siempre.
  simple?: boolean
}): string {
  const { orgName, primaryColor, recipientName, items, totals: tt, currency, notes, quoteRef, agentName, simple, tcRate } = opts
  const today = new Date().toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' })
  const money = (n: number) => formatMoney(n, currency)
  const footRow = (label: string, value: string, color: string, bold = false) =>
    `<tr><td colspan="2" style="padding:4px 0;font-size:13px;color:${color}${bold ? ';font-weight:700' : ''}">${label}</td>
     <td style="padding:4px 0;font-size:13px;color:${color};text-align:right${bold ? ';font-weight:700' : ''}">${value}</td></tr>`
  // Recargo tarjeta / descuento efectivo — línea propia, mismo criterio que
  // el descuento comercial de abajo (ver mismo fix en pdf-branding.ts).
  const medioPagoRow = tt.medioPagoPct !== 0
    ? footRow(
        medioPagoLabel(tt.medioPagoPct),
        `${tt.medioPagoPct > 0 ? '+' : '−'} ${money(Math.abs(tt.medioPagoMonto))}`,
        tt.medioPagoPct > 0 ? '#64748b' : '#10b981',
      )
    : ''
  const foot = simple ? '' :
    footRow('Subtotal (neto)', money(tt.neto), '#64748b')
    + medioPagoRow
    + (tt.descuentoMonto > 0 ? footRow(`Descuento (${tt.descuentoPct}%)`, `− ${money(tt.descuentoMonto)}`, '#10b981') : '')
    + (tt.discriminado && tt.iva.length && (tt.descuentoMonto > 0 || tt.medioPagoPct !== 0) ? footRow('Neto gravado', money(tt.netoGravado), '#94a3b8') : '')
    + (tt.discriminado ? tt.iva.map(b => footRow(`IVA ${String(b.pct).replace('.', ',')}%`, money(b.monto), '#94a3b8')).join('') : '')

  // Mismo criterio que el PDF adjunto (cotizaciones/[id]/page.tsx) — sin
  // esto el cuerpo del mail mostraba el nombre pelado sin el código de
  // producto (SKU/MPN), aunque el PDF sí lo traía. Gremio pide el código
  // para poder pedir por código.
  const rows = items.map(item => {
    const itemSku = item.type === 'PRODUCT' ? (item.sku || item.mpn) : null
    const nameStr = itemSku ? `[${itemSku}] ${item.name}` : item.name
    return `
    <tr>
      <td style="padding:12px 0;color:#1e293b;font-size:14px;border-bottom:1px solid #f1f5f9">
        ${nameStr}${item.quantity > 1 ? ` <span style="color:#64748b">×${item.quantity}</span>` : ''}
      </td>
      <td style="padding:12px 0;color:#64748b;font-size:13px;border-bottom:1px solid #f1f5f9;text-align:center">
        ${BILLING_LABELS[item.billingCycle ?? ''] ?? (item.unit ?? 'mes')}
      </td>
      ${simple ? '' : `<td style="padding:12px 0;color:#1e293b;font-size:14px;font-weight:600;border-bottom:1px solid #f1f5f9;text-align:right">
        ${formatMoney(item.price * item.quantity, item.currency)}
      </td>`}
    </tr>`
  }).join('')

  const notesSection = notes
    ? `<div style="background:#f8fafc;border-left:3px solid ${primaryColor};border-radius:0 8px 8px 0;padding:14px 16px;margin:24px 0;font-size:13px;color:#475569;line-height:1.6">
        <strong style="color:#334155">Notas:</strong><br/>${notes}
       </div>`
    : ''

  return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="font-family:'Segoe UI',Arial,sans-serif;background:#f1f5f9;margin:0;padding:0">
  <div style="max-width:580px;margin:32px auto;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,.08)">
    <div style="background:linear-gradient(135deg,${primaryColor} 0%,#8b5cf6 100%);padding:36px 40px">
      <p style="color:rgba(255,255,255,.75);font-size:11px;font-weight:600;letter-spacing:1.5px;text-transform:uppercase;margin:0 0 8px">Presupuesto de Servicios</p>
      <h1 style="color:#fff;margin:0;font-size:24px;font-weight:700">${orgName}</h1>
      <p style="color:rgba(255,255,255,.75);margin:6px 0 0;font-size:13px">${today}</p>
    </div>
    <div style="padding:36px 40px">
      <p style="font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:1px;margin:0 0 20px">Ref: ${quoteRef}</p>
      <p style="font-size:15px;color:#1e293b;margin:0 0 6px;font-weight:500">Estimado/a <strong>${recipientName}</strong>,</p>
      <p style="font-size:14px;color:#64748b;margin:0 0 28px;line-height:1.6">A continuación encontrará el detalle de los servicios cotizados. Quedamos a su disposición.</p>
      ${currency === 'USD' ? `
      <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:10px 14px;margin:0 0 20px;text-align:center">
        <p style="font-size:12px;color:#b91c1c;font-weight:700;margin:0">
          ${tcRate != null
            ? `TC BNA VENDEDOR DEL DÍA: $${tcRate.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} — a título informativo para calcular el equivalente en pesos.`
            : 'TC BNA VENDEDOR: no se pudo obtener automáticamente — consultar el valor del día antes de operar.'}
        </p>
      </div>` : ''}
      <table style="width:100%;border-collapse:collapse;margin-bottom:8px">
        <thead>
          <tr>
            <th style="text-align:left;font-size:11px;color:#94a3b8;text-transform:uppercase;padding:0 0 10px;border-bottom:2px solid #e2e8f0">Servicio</th>
            <th style="text-align:center;font-size:11px;color:#94a3b8;text-transform:uppercase;padding:0 0 10px;border-bottom:2px solid #e2e8f0">Período</th>
            ${simple ? '' : '<th style="text-align:right;font-size:11px;color:#94a3b8;text-transform:uppercase;padding:0 0 10px;border-bottom:2px solid #e2e8f0">Precio</th>'}
          </tr>
        </thead>
        <tbody>${rows}</tbody>
        <tfoot>
          ${foot}
          <tr>
            <td colspan="2" style="padding:8px 0 4px;font-size:15px;font-weight:700;color:#1e293b;border-top:2px solid #e2e8f0">Total${tt.discriminado ? ' (IVA incl.)' : ''}</td>
            <td style="padding:8px 0 4px;font-size:18px;font-weight:800;color:${primaryColor};text-align:right;border-top:2px solid #e2e8f0">${money(tt.total)}</td>
          </tr>
        </tfoot>
      </table>
      ${notesSection}
      <div style="border-top:1px solid #e2e8f0;padding-top:20px;margin-top:24px">
        <p style="font-size:12px;color:#94a3b8;margin:0">
          Presupuesto preparado por <strong style="color:#64748b">${agentName}</strong> · ${orgName}
        </p>
      </div>
    </div>
    <div style="background:#f8fafc;padding:18px 40px;text-align:center;border-top:1px solid #e2e8f0">
      <p style="font-size:12px;color:#94a3b8;margin:0">Este presupuesto es de carácter informativo y no constituye un contrato.</p>
    </div>
  </div>
</body></html>`
}

// POST /api/cotizador/enviar-mail
// Sends the saved cotizacion by email with the PDF as attachment.
// Body: { cotizacionId: string, pdfBase64: string }
export async function POST(req: NextRequest) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (
      !['SUPER_ADMIN', 'ADMIN', 'SELLER'].includes(payload.role) &&
      !(await roleHasModule(payload.orgId, payload.role, 'cotizador'))
    ) {
      return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })
    }

    const { cotizacionId, pdfBase64 } = await req.json()
    if (!cotizacionId) return NextResponse.json({ error: 'cotizacionId requerido' }, { status: 400 })
    if (!pdfBase64)    return NextResponse.json({ error: 'PDF requerido' },           { status: 400 })

    const db = prisma as any
    const cotScope = await cotizacionScopeWhere(db, payload)

    const cotizacion = await db.cotizacion.findFirst({
      where: {
        id: cotizacionId,
        organizationId: payload.orgId,
        ...(cotScope && { AND: [cotScope] }),
      },
    })
    if (!cotizacion) return NextResponse.json({ error: 'Cotización no encontrada' }, { status: 404 })

    const [org, agent] = await Promise.all([
      prisma.organization.findUnique({
        where:  { id: payload.orgId },
        select: {
          name: true, crmName: true, primaryColor: true,
          smtpHost: true, smtpPort: true, smtpUser: true, smtpPass: true, smtpFrom: true,
          smtpProvider: true, sesRegion: true, sesAccessKeyId: true, sesSecretKey: true, sesFrom: true, sesConfigSet: true,
        },
      }),
      // El vendedor dueño de la cotización, no quien aprieta "Enviar" — un
      // Admin puede estar mandando una cotización que cargó a nombre de
      // otro vendedor (ver sellerId en api/cotizador/send).
      prisma.user.findUnique({
        where:  { id: cotizacion.userId },
        select: { name: true },
      }),
    ])

    const orgName      = org?.name || org?.crmName || 'CRM Pro'
    const primaryColor = org?.primaryColor || '#6366f1'
    const agentName    = agent?.name || 'El equipo'

    // Leyenda obligatoria en cotizaciones USD — si dolarapi falla, se manda
    // igual sin la leyenda (no vale la pena frenar el envío por esto).
    let tcRate: number | null = null
    if (cotizacion.currency === 'USD') {
      // Un reintento antes de resignarse — dolarapi a veces tiene hipos
      // cortos. Si igual falla, el mail sale con el aviso de "no se pudo
      // obtener" en vez de quedarse sin la leyenda (ver buildQuoteHtml).
      try { tcRate = (await getOfficialUsdRate()).venta }
      catch {
        try { tcRate = (await getOfficialUsdRate()).venta } catch { tcRate = null }
      }
    }

    const html = buildQuoteHtml({
      orgName, primaryColor,
      recipientName: cotizacion.recipientName,
      items:         cotizacion.items as QuoteItem[],
      totals:        computeQuoteTotals(cotizacion.items as QuoteItem[], cotizacion.discount ?? 0, cotizacion.ivaDiscriminado === true, cotizacion.medioPagoPct ?? 0),
      currency:      cotizacion.currency,
      notes:         cotizacion.notes ?? undefined,
      quoteRef:      cotizacion.ref,
      agentName,
      simple:        cotizacion.priceMode === 'PUBLICO',
      tcRate,
    })

    const smtpConfig = resolveOrgSmtpConfig(org)

    // Strip the data URI prefix if present (data:application/pdf;base64,...)
    const base64Data = pdfBase64.includes(',') ? pdfBase64.split(',')[1] : pdfBase64
    const pdfBuffer  = Buffer.from(base64Data, 'base64')

    await sendEmail({
      to:      cotizacion.recipientEmail,
      subject: `Presupuesto de Servicios — ${orgName} (${cotizacion.ref})`,
      html,
      smtpConfig,
      attachments: [{
        filename:    `${cotizacion.ref}.pdf`,
        content:     pdfBuffer,
        contentType: 'application/pdf',
      }],
    })

    // Mark as ENVIADA
    await db.cotizacion.update({
      where: { id: cotizacionId },
      data:  { status: 'ENVIADA' },
    })

    return NextResponse.json({ message: 'Email enviado con el presupuesto adjunto' })
  } catch (error) {
    console.error('[COTIZADOR ENVIAR-MAIL]', error)
    const msg = (error as Error).message ?? 'Error al enviar el email'
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
