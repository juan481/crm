import { llamar } from '../dispatch'
import { corto, fecha, plata, porMoneda, unir } from '../format'
import { S, type ToolDef } from './base'
import { empresaNombre } from './nombres'

const TIPOS_CONTACTO = ['NOTA', 'LLAMADA', 'REUNION', 'CHAT'] as const

export const herramientasClientes: ToolDef[] = [
  {
    kind: 'lectura',
    name: 'ver_empresa',
    title: 'Ver empresa',
    description: 'Ficha corta de una empresa/cliente: datos, contactos, oportunidades abiertas, saldo pendiente y últimas notas.',
    props: { id: S.id },
    required: ['id'],
    async run(a) {
      const { data: e } = await llamar('GET /api/empresas/:id', { id: a.id })
      const r = e.resumen ?? {}
      const out = [
        unir(e.name, e.isCliente && 'cliente', e.esProveedor && 'proveedor', e.estadoEfectivo, e.cuit && `CUIT ${e.cuit}`, e.condicionIva),
        unir(e.activity, [e.city, e.province].filter(Boolean).join(', '), e.website, e.owner?.name && `vendedor: ${e.owner.name}`),
        e.alertaInterna && `ALERTA: ${corto(e.alertaInterna, 160)}`,
        `Pendiente: ${r.facturasPendientes ?? 0} facturas (${porMoneda(r.saldoPendiente)}) · tickets abiertos ${r.ticketsAbiertos ?? 0} · tareas ${r.tareasPendientes ?? 0} · cotizaciones ${r.cotizaciones ?? 0}`,
      ]
      if (r.dealsAbiertos?.length) out.push(`Oportunidades: ${r.dealsAbiertos.map((d: any) => `${corto(d.title, 40)} [${d.stage}] ${plata(d.amount, d.currency)} id:${d.id}`).join(' | ')}`)
      if (e.contactos?.length) {
        out.push(`Contactos (${e.contactos.length}):`)
        for (const c of e.contactos.slice(0, 6)) out.push(`- ${unir(`${c.firstName ?? ''} ${c.lastName ?? ''}`.trim(), c.role, c.phone, c.email)}`)
      }
      const activos = (e.serviciosRecurrentes ?? []).filter((s: any) => s.estado === 'ACTIVO')
      if (activos.length) out.push(`Abonos activos: ${activos.length}`)
      try {
        const notas = await llamar('GET /api/empresas/:id/notas', { id: a.id })
        const ult = (notas.data ?? []).slice(0, 5)
        if (ult.length) {
          out.push('Últimas notas:')
          for (const n of ult) out.push(`- ${fecha(n.createdAt)} ${n.tipo}${n.user?.name ? ` (${n.user.name})` : ''}: ${corto(n.content, 140)}`)
        }
      } catch { /* sin permiso para notas: se omiten */ }
      return out.filter(Boolean).join('\n')
    },
  },
  {
    kind: 'escritura',
    name: 'registrar_contacto',
    title: 'Registrar contacto',
    description: 'Deja en el historial de una empresa una llamada, reunión, chat o nota (cuenta como contacto en Mi día si es llamada/reunión/chat o tiene minutos).',
    props: {
      empresa_id: S.id,
      tipo: S.enumDe(TIPOS_CONTACTO),
      texto: S.texto(4000),
      minutos: { type: 'integer', minimum: 0, maximum: 600 },
    },
    required: ['empresa_id', 'tipo', 'texto'],
    async preview(a, ctx) {
      const nombre = await empresaNombre(ctx, a.empresa_id)
      return `${a.tipo} en ${nombre}${a.minutos ? ` (${a.minutos} min)` : ''}:\n${corto(a.texto, 400)}`
    },
    async ejecutar(a) {
      const r = await llamar('POST /api/empresas/:id/notas', {
        id: a.empresa_id, json: { content: a.texto, tipo: a.tipo, estimatedMinutes: a.minutos ?? 0 },
      })
      return { texto: `${a.tipo} registrada en el historial.`, entidadId: r.data?.id }
    },
  },
  {
    kind: 'escritura',
    name: 'crear_empresa',
    title: 'Crear empresa',
    description: 'Da de alta una empresa (cliente, prospecto o proveedor). Avisa si ya existe una parecida.',
    props: {
      nombre: S.texto(200),
      es_cliente: { type: 'boolean' },
      es_proveedor: { type: 'boolean' },
      tipo_cliente: S.enumDe(['EMPRESA', 'CONSUMIDOR_FINAL']),
      cuit: S.texto(20),
      actividad: S.texto(200),
      ciudad: S.texto(100),
      provincia: S.texto(100),
      web: S.texto(200),
    },
    required: ['nombre'],
    async preview(a) {
      const parecidas = await llamar('GET /api/empresas', { query: { search: String(a.nombre).slice(0, 40), limit: 5 } })
      const aviso = parecidas.data.length
        ? `\nATENCIÓN, ya existen parecidas: ${parecidas.data.map((e: any) => `${e.name} (id:${e.id})`).join(', ')}. Confirmá con el usuario que no es un duplicado.`
        : ''
      return unir(`Nueva empresa: ${a.nombre}`, a.es_cliente && 'cliente', a.es_proveedor && 'proveedor', a.tipo_cliente, a.cuit && `CUIT ${a.cuit}`, a.actividad, a.ciudad, a.provincia, a.web) + aviso
    },
    async ejecutar(a) {
      const r = await llamar('POST /api/empresas', {
        json: {
          name: a.nombre, isCliente: a.es_cliente === true, esProveedor: a.es_proveedor === true, tipoCliente: a.tipo_cliente,
          cuit: a.cuit, activity: a.actividad, city: a.ciudad, province: a.provincia, website: a.web,
        },
      })
      return { texto: `Empresa creada: ${r.data.name} · id:${r.data.id}`, entidadId: r.data.id }
    },
  },
  {
    kind: 'lectura',
    name: 'cuenta_corriente',
    title: 'Cuenta corriente',
    description: 'Sin empresa_id: quiénes deben y cuánto. Con empresa_id: saldo y últimos movimientos de esa empresa.',
    props: { empresa_id: S.id },
    async run(a) {
      if (!a.empresa_id) {
        const r = await llamar('GET /api/cuenta-corriente')
        const filas = [...r.data].sort((x: any, y: any) => Object.values(y.saldoPorMoneda as Record<string, number>).reduce((s, v) => s + v, 0) - Object.values(x.saldoPorMoneda as Record<string, number>).reduce((s, v) => s + v, 0))
        if (!filas.length) return 'Nadie tiene saldo pendiente.'
        const total: Record<string, number> = {}
        for (const f of filas) for (const [m, v] of Object.entries(f.saldoPorMoneda as Record<string, number>)) total[m] = (total[m] ?? 0) + v
        return `Deudores (${filas.length}) · total ${porMoneda(total)}:\n` + filas.slice(0, 25).map((f: any) =>
          unir(`- ${f.nombre}`, porMoneda(f.saldoPorMoneda), `${f.facturas} fact.`, f.vencidas && `${f.vencidas} vencidas`, `id:${f.empresaId}`)).join('\n') +
          (filas.length > 25 ? `\n(+${filas.length - 25} más)` : '')
      }
      const r = await llamar('GET /api/cuenta-corriente', { query: { empresaId: a.empresa_id } })
      const movs = r.data.movimientos.slice(0, 12)
      return `${r.data.empresa.name} · saldo ${porMoneda(r.data.saldoPorMoneda)}\n` +
        (movs.length ? movs.map((m: any) => `- ${fecha(m.fecha)} ${corto(m.concepto, 70)} ${m.debe ? `+${plata(m.debe, m.currency)}` : `-${plata(m.haber, m.currency)}`}`).join('\n') : 'Sin movimientos.')
    },
  },
]

