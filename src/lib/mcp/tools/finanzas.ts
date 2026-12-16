import { argentinaDayKey } from '@/lib/timezone'
import { CATEGORIAS_GASTO, MEDIOS_PAGO_GASTO } from '@/lib/gastos'
import { MEDIO_PAGO_VALUES } from '@/lib/medios-pago'
import { llamar, ToolError } from '../dispatch'
import { corto, fecha, masResultados, numeroFactura, plata, porMoneda, unir } from '../format'
import { S, type ToolDef } from './base'
import { empresaNombre } from './nombres'

const ESTADOS_FACTURA = { pendiente: 'PENDING', vencida: 'OVERDUE', pagada: 'PAID', cancelada: 'CANCELLED' } as const

function lineaFactura(f: any, hoy: string): string {
  const vence = fecha(f.dueDate)
  const atrasada = f.status === 'OVERDUE' || (f.status === 'PENDING' && vence < hoy)
  return unir(
    `- ${numeroFactura(f)}`, f.empresa?.name ?? f.client?.name, plata(f.amount, f.currency),
    f.saldo != null && f.saldo < f.amount && f.saldo > 0 && `saldo ${plata(f.saldo, f.currency)}`,
    `vence ${vence}${atrasada ? ' (VENCIDA)' : ''}`, f.status, f.description && corto(f.description, 50), `id:${f.id}`,
  )
}

export const herramientasFinanzas: ToolDef[] = [
  {
    kind: 'lectura',
    name: 'listar_facturas',
    title: 'Listar facturas',
    description: 'Facturas a cobrar. Por defecto las impagas (pendientes y vencidas) con saldo, más totales por cobrar y cobrado del mes.',
    props: {
      estado: S.enumDe(['impagas', 'pendiente', 'vencida', 'pagada', 'cancelada']),
      empresa_id: S.id,
      texto: S.texto(80, 'nombre del cliente'),
      pagina: S.pagina,
    },
    async run(a) {
      const pagina = Number(a.pagina ?? 1)
      const estados: string[] = !a.estado || a.estado === 'impagas'
        ? ['PENDING', 'OVERDUE'] : [ESTADOS_FACTURA[a.estado as keyof typeof ESTADOS_FACTURA]]
      const porEstado = Math.floor(24 / estados.length)
      const res = await Promise.all(estados.map((status, i) => llamar('GET /api/invoices', {
        query: { status, empresaId: a.empresa_id, search: a.texto, page: pagina, limit: porEstado, summary: i === 0 ? undefined : 'false' },
      })))
      const filas = res.flatMap((r) => r.data).sort((x: any, y: any) => fecha(x.dueDate).localeCompare(fecha(y.dueDate)))
      const total = res.reduce((s, r) => s + r.total, 0)
      const sum = res[0].summary
      const cab = sum ? `Por cobrar ${porMoneda(sum.pendingByCurrency)} · cobrado este mes ${porMoneda(sum.paidByCurrency)} · vencidas ${sum.overdueCount}\n` : ''
      if (!filas.length) return `${cab}No hay facturas con ese filtro.`
      const hoy = argentinaDayKey()
      return `${cab}Facturas (${filas.length} de ${total}):\n${filas.map((f: any) => lineaFactura(f, hoy)).join('\n')}${masResultados(total, filas.length, pagina, porEstado * estados.length)}`
    },
  },
  {
    kind: 'lectura',
    name: 'ver_factura',
    title: 'Ver factura',
    description: 'Detalle de una factura con sus cobros y saldo.',
    props: { id: S.id },
    required: ['id'],
    async run(a) {
      const { data: f } = await llamar('GET /api/invoices/:id/pagos', { id: a.id })
      const pagos = (f.payments ?? []).filter((p: any) => p.status === 'APPROVED')
      return [
        unir(`Factura ${numeroFactura(f)}`, f.empresa?.name ?? f.client?.name, f.status, f.description && corto(f.description, 80)),
        `Total ${plata(f.amount, f.currency)} · cobrado ${plata(f.cobrado, f.currency)} · saldo ${plata(f.saldo, f.currency)}`,
        ...pagos.map((p: any) => `- ${fecha(p.paidAt ?? p.createdAt)} ${p.metodo ?? p.provider} ${plata(p.amount, p.currency)}`),
      ].join('\n')
    },
  },
  {
    kind: 'escritura',
    name: 'crear_factura',
    title: 'Crear factura',
    description: 'Registra una factura a cobrar (pendiente) a una empresa. Es el registro interno del CRM; no emite comprobante fiscal.',
    props: {
      empresa_id: S.id,
      monto: S.monto,
      moneda: S.moneda,
      vence: S.fecha,
      descripcion: S.texto(500),
    },
    required: ['empresa_id', 'monto', 'moneda', 'vence'],
    async preview(a, ctx) {
      const nombre = await empresaNombre(ctx, a.empresa_id)
      return unir(`Factura a ${nombre}`, plata(a.monto, a.moneda), `vence ${a.vence}`, 'queda PENDIENTE') + (a.descripcion ? `\n${corto(a.descripcion, 200)}` : '')
    },
    async ejecutar(a) {
      const r = await llamar('POST /api/invoices', {
        json: { empresaId: a.empresa_id, amount: a.monto, currency: a.moneda, dueDate: a.vence, description: a.descripcion, status: 'PENDING' },
      })
      return { texto: `Factura creada: ${r.data.empresa?.name} ${plata(r.data.amount, r.data.currency)} · id:${r.data.id}`, entidadId: r.data.id }
    },
  },
  {
    kind: 'escritura',
    name: 'registrar_cobro',
    title: 'Registrar cobro',
    externo: true,
    description: 'Registra un cobro (total o parcial) de una factura. Sin monto = cobra todo el saldo. enviar_comprobante decide si el cliente recibe el comprobante por mail: si el usuario no lo dijo, preguntale.',
    props: {
      factura_id: S.id,
      metodo: S.enumDe(MEDIO_PAGO_VALUES),
      enviar_comprobante: { type: 'boolean', description: 'true = mail con el comprobante al cliente; false = se registra sin avisarle' },
      monto: S.monto,
      fecha: { ...S.fecha, description: 'AAAA-MM-DD, si no fue hoy' },
    },
    required: ['factura_id', 'metodo', 'enviar_comprobante'],
    async preview(a) {
      if (a.fecha && a.fecha > argentinaDayKey()) throw new ToolError('La fecha del cobro no puede ser futura.')
      const { data: f } = await llamar('GET /api/invoices/:id/pagos', { id: a.factura_id })
      if (f.status === 'PAID' || f.status === 'CANCELLED' || f.saldo <= 0) throw new ToolError(`La factura ${numeroFactura(f)} no tiene saldo (${f.status}).`)
      const monto = a.monto ?? f.saldo
      if (monto > f.saldo + 0.01) throw new ToolError(`El monto supera el saldo (${plata(f.saldo, f.currency)}).`)
      const resto = Math.round((f.saldo - monto) * 100) / 100
      return [
        `Cobro de ${plata(monto, f.currency)} por ${a.metodo}${a.fecha ? ` el ${a.fecha}` : ' hoy'}`,
        `Factura ${numeroFactura(f)} · ${f.empresa?.name ?? f.client?.name} · saldo actual ${plata(f.saldo, f.currency)}`,
        resto > 0 ? `Queda saldo ${plata(resto, f.currency)} (pago parcial).` : 'La factura queda PAGADA.',
        a.enviar_comprobante ? 'SE LE ENVÍA el comprobante por mail al cliente.' : 'NO se le avisa al cliente (sin mail).',
      ].join('\n')
    },
    async ejecutar(a) {
      const r = await llamar('POST /api/invoices/:id/pagos', {
        id: a.factura_id, json: { metodo: a.metodo, monto: a.monto ?? null, fecha: a.fecha, enviarComprobante: a.enviar_comprobante === true },
      })
      const d = r.data ?? {}
      return { texto: `Cobro registrado (${plata(d.monto, d.currency)}). ${d.pagada ? 'Factura pagada.' : `Saldo restante ${plata(d.saldo, d.currency)}.`} ${a.enviar_comprobante ? 'Comprobante enviado al cliente.' : 'Sin mail al cliente.'}`, entidadId: d.paymentId ?? a.factura_id }
    },
  },
  {
    kind: 'lectura',
    name: 'listar_gastos',
    title: 'Listar gastos',
    description: 'Gastos del mes (por defecto el actual) con totales por categoría.',
    props: { mes: S.mes },
    async run(a) {
      const r = await llamar('GET /api/gastos', { query: { mes: a.mes } })
      const cats = Object.entries(r.totales?.porCategoria ?? {}).map(([c, m]) => `${c}: ${porMoneda(m as Record<string, number>)}`)
      const out = [`Gastos ${r.mes} · total ${porMoneda(r.totales?.porMoneda)} · ${r.data.length} cargas`]
      if (cats.length) out.push(`Por categoría: ${cats.join(' | ')}`)
      for (const g of r.data.slice(0, 20)) out.push(unir(`- ${g.fecha}`, g.categoria, plata(g.monto, g.moneda), g.proveedor?.name, g.concepto && corto(g.concepto, 50), g.medioPago))
      if (r.data.length > 20) out.push(`(+${r.data.length - 20} más)`)
      return out.join('\n')
    },
  },
  {
    kind: 'escritura',
    name: 'cargar_gasto',
    title: 'Cargar gasto',
    description: 'Carga un gasto del día a día. Proveedor por id, o por nombre (si no existe se crea como proveedor).',
    props: {
      categoria: S.enumDe(CATEGORIAS_GASTO),
      monto: S.monto,
      moneda: S.moneda,
      fecha: { ...S.fecha, description: 'AAAA-MM-DD (defecto hoy, no futura)' },
      medio_pago: S.enumDe(MEDIOS_PAGO_GASTO.map((m) => m.value)),
      proveedor_id: S.id,
      proveedor_nombre: S.texto(200),
      concepto: S.texto(500),
    },
    required: ['categoria', 'monto'],
    async preview(a, ctx) {
      const dia = a.fecha ?? argentinaDayKey()
      if (dia > argentinaDayKey()) throw new ToolError('La fecha no puede ser futura.')
      let prov: string | null = null
      if (a.proveedor_id) prov = await empresaNombre(ctx, a.proveedor_id)
      else if (a.proveedor_nombre) {
        const r = await llamar('GET /api/empresas', { query: { search: String(a.proveedor_nombre).slice(0, 40), limit: 5 } })
        const exacto = r.data.find((e: any) => e.name.toLowerCase() === String(a.proveedor_nombre).trim().toLowerCase())
        prov = exacto ? exacto.name : `${a.proveedor_nombre} (NUEVO proveedor, se crea)`
      }
      return unir(`Gasto ${dia}`, a.categoria, plata(a.monto, a.moneda ?? 'ARS'), a.medio_pago, prov && `proveedor: ${prov}`) + (a.concepto ? `\n${corto(a.concepto, 200)}` : '')
    },
    async ejecutar(a) {
      const r = await llamar('POST /api/gastos', {
        form: {
          fecha: a.fecha ?? argentinaDayKey(), categoria: a.categoria, monto: String(a.monto), moneda: a.moneda ?? 'ARS',
          medioPago: a.medio_pago, proveedorId: a.proveedor_id, proveedorNombre: a.proveedor_id ? undefined : a.proveedor_nombre, concepto: a.concepto,
        },
      })
      return { texto: `Gasto cargado: ${a.categoria} ${plata(a.monto, a.moneda ?? 'ARS')} · id:${r.data.id}`, entidadId: r.data.id }
    },
  },
  {
    kind: 'lectura',
    name: 'compras_por_pagar',
    title: 'Compras por pagar',
    description: 'Facturas de proveedores con saldo, vencidas y lo que vence en 30 días.',
    async run() {
      const r = await llamar('GET /api/compras/por-pagar')
      const t = r.totales ?? {}
      const out = [`Sin pagar ${porMoneda(t.sinPagar)} · vencido ${porMoneda(t.vencido)} · próximos 30 días ${porMoneda(t.prox30)} · a debitar ${porMoneda(t.aDebitar)}`]
      for (const c of r.data.slice(0, 20)) {
        out.push(unir(`- ${c.proveedor?.name}`, c.comprobante, `saldo ${plata(c.saldo, c.moneda)}`, c.vencimiento && `vence ${fecha(c.vencimiento)}${c.vencido ? ' (VENCIDA)' : ''}`, `id:${c.id}`))
      }
      if (r.data.length > 20) out.push(`(+${r.data.length - 20} más)`)
      if (!r.data.length) out.push('No hay compras con saldo.')
      return out.join('\n')
    },
  },
  {
    kind: 'escritura',
    name: 'registrar_pago_proveedor',
    title: 'Registrar pago a proveedor',
    description: 'Registra un pago (total o parcial) de una compra a proveedor.',
    props: {
      compra_id: S.id,
      monto: S.monto,
      fecha: { ...S.fecha, description: 'AAAA-MM-DD (defecto hoy; puede ser futura si es un débito/cheque)' },
      medio: S.texto(60),
      nota: S.texto(300),
    },
    required: ['compra_id', 'monto'],
    async preview(a) {
      const { data: c } = await llamar('GET /api/compras/:id', { id: a.compra_id })
      const pagado = (c.pagos ?? []).reduce((s: number, p: any) => s + p.monto, 0)
      const saldo = Math.round((c.total - pagado) * 100) / 100
      if (c.estado === 'ANULADA') throw new ToolError('La compra está anulada.')
      if (a.monto > saldo + 0.01) throw new ToolError(`El pago supera el saldo de la compra (${plata(saldo, c.moneda)}).`)
      return unir(`Pago a ${c.proveedor?.name}`, plata(a.monto, c.moneda), a.fecha ?? 'hoy', a.medio) +
        `\nCompra ${[c.tipoComprobante, c.numeroComprobante].filter(Boolean).join(' ') || `#${c.numero ?? ''}`} · total ${plata(c.total, c.moneda)} · saldo actual ${plata(saldo, c.moneda)}`
    },
    async ejecutar(a) {
      const r = await llamar('POST /api/compras/:id/pagos', { id: a.compra_id, json: { monto: a.monto, fecha: a.fecha, medio: a.medio, nota: a.nota } })
      return { texto: `Pago registrado. Saldo de la compra: ${plata(r.data.saldo)}.`, entidadId: r.data.pago?.id ?? a.compra_id }
    },
  },
]
