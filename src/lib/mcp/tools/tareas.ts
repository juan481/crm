import { argentinaDayKey } from '@/lib/timezone'
import { llamar, ToolError } from '../dispatch'
import { corto, fecha, masResultados, unir } from '../format'
import { S, type CtxOrg, type ToolDef } from './base'
import { empresaNombre, usuarioNombre } from './nombres'

const ESTADOS = ['PENDIENTE', 'EN_CURSO', 'HECHA'] as const
const PRIORIDADES = ['BAJA', 'MEDIA', 'ALTA', 'URGENTE'] as const

function lineaTarea(t: any, hoy: string): string {
  const vence = fecha(t.dueDate)
  const vencida = vence && vence < hoy && t.status !== 'HECHA'
  return unir(
    `- ${corto(t.title, 80)} [${t.status}·${t.priority}]`,
    vence && `vence ${vence}${vencida ? ' (VENCIDA)' : ''}`,
    t.assignedTo?.name, t.empresa?.name, t.deal?.title && `opp: ${corto(t.deal.title, 40)}`,
    `id:${t.id}`,
  )
}

async function tareaVisible(id: string) {
  const r = await llamar('GET /api/tareas/:id', { id })
  return r.data
}

export const herramientasTareas: ToolDef[] = [
  {
    kind: 'lectura',
    name: 'listar_tareas',
    title: 'Listar tareas',
    description: 'Lista tareas. Por defecto: las abiertas (pendientes y en curso) del usuario.',
    props: {
      estado: S.enumDe(['abiertas', ...ESTADOS]),
      de: { type: 'string', maxLength: 64, description: '"mias" (defecto), "todas" o id de usuario' },
      empresa_id: S.id,
      texto: S.texto(80),
      pagina: S.pagina,
    },
    async run(a, ctx) {
      const pagina = Number(a.pagina ?? 1)
      const de = a.de ?? 'mias'
      const base = {
        assignedToId: de === 'mias' ? ctx.user.id : de === 'todas' ? undefined : de,
        empresaId: a.empresa_id, search: a.texto, page: pagina,
      }
      const hoy = argentinaDayKey()
      const estados = !a.estado || a.estado === 'abiertas' ? ['PENDIENTE', 'EN_CURSO'] : [a.estado]
      const porEstado = Math.floor(24 / estados.length)
      const res = await Promise.all(estados.map((status) => llamar('GET /api/tareas', { query: { ...base, status, limit: porEstado } })))
      const tareas = res.flatMap((r) => r.data)
        .sort((x: any, y: any) => (fecha(x.dueDate) || '9999').localeCompare(fecha(y.dueDate) || '9999'))
      const total = res.reduce((s, r) => s + r.total, 0)
      if (!tareas.length) return 'No hay tareas con ese filtro.'
      return `Tareas (${tareas.length} de ${total}):\n${tareas.map((t: any) => lineaTarea(t, hoy)).join('\n')}${masResultados(total, tareas.length, pagina, porEstado * estados.length)}`
    },
  },
  {
    kind: 'escritura',
    name: 'crear_tarea',
    title: 'Crear tarea',
    description: 'Crea una tarea (por defecto asignada al usuario). Avisa por mail al asignado si es otra persona.',
    props: {
      titulo: S.texto(200),
      descripcion: S.texto(4000),
      prioridad: S.enumDe(PRIORIDADES),
      vence: S.fecha,
      asignado_id: S.id,
      empresa_id: S.id,
      oportunidad_id: S.id,
      ticket_id: S.id,
    },
    required: ['titulo'],
    async preview(a, ctx) {
      const [asignado, empresa] = await Promise.all([usuarioNombre(ctx, a.asignado_id), empresaNombre(ctx, a.empresa_id)])
      return [
        `Crear tarea: "${a.titulo}"`,
        unir(`Prioridad ${a.prioridad ?? 'MEDIA'}`, a.vence && `vence ${a.vence}`, `asignada a ${asignado ?? `${ctx.user.name} (vos)`}`),
        empresa && `Empresa: ${empresa}`,
        a.oportunidad_id && `Oportunidad: ${a.oportunidad_id}`,
        a.ticket_id && `Ticket: ${a.ticket_id}`,
        a.descripcion && `Detalle: ${corto(a.descripcion, 200)}`,
      ].filter(Boolean).join('\n')
    },
    async ejecutar(a) {
      const r = await llamar('POST /api/tareas', {
        json: {
          title: a.titulo, description: a.descripcion, priority: a.prioridad, dueDate: a.vence,
          assignedToId: a.asignado_id, empresaId: a.empresa_id, dealId: a.oportunidad_id, ticketId: a.ticket_id,
        },
      })
      return { texto: `Tarea creada: "${r.data.title}" · asignada a ${r.data.assignedTo?.name} · id:${r.data.id}`, entidadId: r.data.id }
    },
  },
  {
    kind: 'escritura',
    name: 'actualizar_tarea',
    title: 'Actualizar tarea',
    description: 'Cambia estado (ej. HECHA para completarla), fecha, prioridad, título, detalle o responsable de una tarea.',
    props: {
      id: S.id,
      estado: S.enumDe(ESTADOS),
      titulo: S.texto(200),
      descripcion: S.texto(4000),
      prioridad: S.enumDe(PRIORIDADES),
      vence: { anyOf: [S.fecha, { type: 'string', const: 'quitar' }] },
      asignado_id: S.id,
    },
    required: ['id'],
    async preview(a, ctx: CtxOrg) {
      const t = await tareaVisible(a.id)
      const cambios: string[] = []
      if (a.estado && a.estado !== t.status) cambios.push(`estado ${t.status} → ${a.estado}`)
      if (a.titulo) cambios.push(`título → "${a.titulo}"`)
      if (a.descripcion) cambios.push(`detalle → ${corto(a.descripcion, 120)}`)
      if (a.prioridad && a.prioridad !== t.priority) cambios.push(`prioridad ${t.priority} → ${a.prioridad}`)
      if (a.vence) cambios.push(`vence ${fecha(t.dueDate) || 'sin fecha'} → ${a.vence === 'quitar' ? 'sin fecha' : a.vence}`)
      if (a.asignado_id && a.asignado_id !== t.assignedToId) cambios.push(`responsable ${t.assignedTo?.name} → ${await usuarioNombre(ctx, a.asignado_id)}`)
      if (!cambios.length) throw new ToolError('No hay cambios respecto de la tarea actual.')
      return `Tarea "${corto(t.title, 80)}":\n- ${cambios.join('\n- ')}`
    },
    async ejecutar(a) {
      const body: Record<string, unknown> = {}
      if (a.estado) body.status = a.estado
      if (a.titulo) body.title = a.titulo
      if (a.descripcion) body.description = a.descripcion
      if (a.prioridad) body.priority = a.prioridad
      if (a.vence) body.dueDate = a.vence === 'quitar' ? null : a.vence
      if (a.asignado_id) body.assignedToId = a.asignado_id
      const r = await llamar('PATCH /api/tareas/:id', { id: a.id, json: body })
      return { texto: `Tarea actualizada: "${corto(r.data.title, 80)}" [${r.data.status}] · ${r.data.assignedTo?.name}`, entidadId: a.id }
    },
  },
  {
    kind: 'escritura',
    name: 'comentar_tarea',
    title: 'Comentar tarea',
    description: 'Agrega un comentario a una tarea.',
    props: { id: S.id, texto: S.texto(4000) },
    required: ['id', 'texto'],
    async preview(a) {
      const t = await tareaVisible(a.id)
      return `Comentario en "${corto(t.title, 80)}":\n${corto(a.texto, 400)}`
    },
    async ejecutar(a) {
      const r = await llamar('POST /api/tareas/:id/comments', { id: a.id, json: { content: a.texto } })
      return { texto: 'Comentario agregado.', entidadId: r.data?.id ?? a.id }
    },
  },
]
