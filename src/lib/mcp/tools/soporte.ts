import { llamar, ToolError } from '../dispatch'
import { corto, fecha, masResultados, unir } from '../format'
import { S, type ToolDef } from './base'
import { empresaNombre, usuarioNombre } from './nombres'

const ESTADOS = ['ABIERTO', 'EN_PROCESO', 'ESPERANDO', 'RESUELTO', 'CERRADO'] as const
const PRIORIDADES = ['BAJA', 'MEDIA', 'ALTA', 'URGENTE'] as const
const CATEGORIAS = ['SOPORTE', 'BUG', 'FACTURACION', 'CONSULTA', 'RRHH'] as const
const num = (n: number) => `#${String(n).padStart(4, '0')}`

export const herramientasSoporte: ToolDef[] = [
  {
    kind: 'lectura',
    name: 'listar_tickets',
    title: 'Listar tickets',
    description: 'Tickets de soporte. Por defecto los abiertos (abierto, en proceso, esperando).',
    props: {
      estado: S.enumDe(['abiertos', ...ESTADOS]),
      prioridad: S.enumDe(PRIORIDADES),
      de: S.enumDe(['mios', 'todos']),
      empresa_id: S.id,
      texto: S.texto(80),
      pagina: S.pagina,
    },
    async run(a, ctx) {
      const pagina = Number(a.pagina ?? 1)
      const estados: string[] = !a.estado || a.estado === 'abiertos' ? ['ABIERTO', 'EN_PROCESO', 'ESPERANDO'] : [a.estado]
      const porEstado = Math.floor(24 / estados.length)
      const res = await Promise.all(estados.map((status) => llamar('GET /api/tickets', {
        query: { status, priority: a.prioridad, empresaId: a.empresa_id, search: a.texto, assignedToId: a.de === 'mios' ? ctx.user.id : undefined, page: pagina, limit: porEstado },
      })))
      const ts = res.flatMap((r) => r.data).sort((x: any, y: any) => y.createdAt.localeCompare(x.createdAt))
      const total = res.reduce((s, r) => s + r.total, 0)
      if (!ts.length) return 'No hay tickets con ese filtro.'
      const ahora = Date.now()
      return `Tickets (${ts.length} de ${total}):\n` + ts.map((t: any) => unir(
        `- ${num(t.number)} ${corto(t.title, 70)} [${t.status}·${t.priority}]`, t.empresa?.name ?? t.client?.name,
        t.assignedTo?.name, `abierto ${fecha(t.createdAt)}`, t.slaDueAt && new Date(t.slaDueAt).getTime() < ahora && !['RESUELTO', 'CERRADO'].includes(t.status) && 'FUERA DE PLAZO',
        `id:${t.id}`,
      )).join('\n') + masResultados(total, ts.length, pagina, porEstado * estados.length)
    },
  },
  {
    kind: 'escritura',
    name: 'crear_ticket',
    title: 'Crear ticket',
    externo: true,
    description: 'Abre un ticket de soporte. Si se indica email del cliente, recibe los avisos del ticket como en la app.',
    props: {
      titulo: S.texto(200),
      descripcion: S.texto(4000),
      prioridad: S.enumDe(PRIORIDADES),
      categoria: S.enumDe(CATEGORIAS),
      empresa_id: S.id,
      asignado_id: S.id,
      email_cliente: { type: 'string', pattern: '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$', maxLength: 200 },
      nombre_cliente: S.texto(120),
    },
    required: ['titulo', 'descripcion'],
    async preview(a, ctx) {
      const [empresa, asignado] = await Promise.all([empresaNombre(ctx, a.empresa_id), usuarioNombre(ctx, a.asignado_id)])
      return [
        `Nuevo ticket: "${a.titulo}" [${a.prioridad ?? 'MEDIA'}${a.categoria ? `·${a.categoria}` : ''}]`,
        unir(empresa && `Empresa: ${empresa}`, asignado && `asignado a ${asignado}`, a.email_cliente && `aviso a ${a.email_cliente}`),
        corto(a.descripcion, 300),
      ].filter(Boolean).join('\n')
    },
    async ejecutar(a) {
      const r = await llamar('POST /api/tickets', {
        json: {
          title: a.titulo, description: a.descripcion, priority: a.prioridad, category: a.categoria,
          empresaId: a.empresa_id, assignedToId: a.asignado_id, recipientEmail: a.email_cliente, recipientName: a.nombre_cliente,
        },
      })
      return { texto: `Ticket creado ${num(r.data.number)} · id:${r.data.id}`, entidadId: r.data.id }
    },
  },
  {
    kind: 'escritura',
    name: 'responder_ticket',
    title: 'Responder ticket',
    externo: true,
    description: 'Agrega una nota a un ticket (interna por defecto; publico=true se la manda por mail al cliente) y opcionalmente cambia su estado.',
    props: {
      id: S.id,
      texto: S.texto(4000),
      publico: { type: 'boolean' },
      estado: S.enumDe(ESTADOS),
    },
    required: ['id', 'texto'],
    async preview(a) {
      const { data: t } = await llamar('GET /api/tickets/:id', { id: a.id })
      const destino = t.recipientEmail || t.client?.email
      if (a.publico && !destino) throw new ToolError('El ticket no tiene email de contacto: la respuesta pública no le llegaría al cliente. Usá una nota interna.')
      return [
        `${a.publico ? `Respuesta PÚBLICA (se manda por mail a ${destino})` : 'Nota interna'} en ${num(t.number)} "${corto(t.title, 70)}":`,
        corto(a.texto, 400),
        a.estado && a.estado !== t.status && `Estado ${t.status} → ${a.estado}`,
      ].filter(Boolean).join('\n')
    },
    async ejecutar(a) {
      const m = await llamar('POST /api/tickets/:id/messages', { id: a.id, json: { content: a.texto, isInternal: !a.publico } })
      let estado = ''
      if (a.estado) {
        const r = await llamar('PATCH /api/tickets/:id', { id: a.id, json: { status: a.estado } })
        estado = ` Estado: ${r.data?.status ?? a.estado}.`
      }
      const aviso = a.publico ? (m.emailNotified ? ' Mail enviado al cliente.' : ` ${m.emailError ?? 'El mail no se pudo enviar.'}`) : ''
      return { texto: `${a.publico ? 'Respuesta' : 'Nota interna'} agregada.${aviso}${estado}`, entidadId: a.id }
    },
  },
]
