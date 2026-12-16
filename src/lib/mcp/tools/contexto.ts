import { argentinaDayKey } from '@/lib/timezone'
import { llamar, ToolError } from '../dispatch'
import { corto, fecha, unir } from '../format'
import { elegirOrg } from '../session'
import { S, type ToolDef } from './base'

function sumarDias(dia: string, n: number): string {
  const d = new Date(`${dia}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export const herramientasContexto: ToolDef[] = [
  {
    kind: 'contexto',
    name: 'organizaciones',
    title: 'Organizaciones',
    description: 'Organizaciones del usuario en JustCRM y cuál está activa.',
    async run(_a, ctx) {
      const lineas = ctx.orgs.map((o) => `- ${o.name} (${o.role}) id:${o.id}${ctx.org?.id === o.id ? ' ← activa' : ''}`)
      const pie = ctx.orgs.length > 1 && !ctx.org ? '\nFalta elegir: preguntale al usuario y usá elegir_organizacion.' : ''
      return `${ctx.user.name}:\n${lineas.join('\n')}${pie}`
    },
  },
  {
    kind: 'contexto',
    modifica: true,
    name: 'elegir_organizacion',
    title: 'Elegir organización',
    description: 'Fija en qué organización trabajar (solo si el usuario tiene varias). Usala únicamente con la organización que el usuario eligió explícitamente.',
    props: { organizacion: S.texto(120, 'id o nombre exacto') },
    required: ['organizacion'],
    async run(a, ctx) {
      const q = String(a.organizacion).trim().toLowerCase()
      const org = ctx.orgs.find((o) => o.id === a.organizacion)
        ?? ctx.orgs.find((o) => o.name.trim().toLowerCase() === q)
      if (!org) throw new ToolError(`No tenés acceso a "${a.organizacion}". Opciones: ${ctx.orgs.map((o) => o.name).join(', ')}`)
      if (ctx.orgs.length > 1) await elegirOrg(ctx.conexionId, org.id)
      ctx.org = org
      return `Trabajando en ${org.name} (rol ${org.role}). Se mantiene mientras la uses; tras 12 h sin uso se vuelve a preguntar.`
    },
  },
  {
    kind: 'lectura',
    name: 'buscar',
    title: 'Buscar',
    description: 'Busca y devuelve ids de empresas, proveedores, contactos, usuarios del equipo o tickets.',
    props: {
      texto: S.texto(80),
      tipo: S.enumDe(['empresa', 'proveedor', 'contacto', 'usuario', 'ticket']),
    },
    required: ['texto', 'tipo'],
    async run(a) {
      const texto = String(a.texto).trim()
      if (texto.length < 2) throw new ToolError('Escribí al menos 2 letras.')
      switch (a.tipo) {
        case 'empresa':
        case 'proveedor': {
          const r = await llamar('GET /api/empresas', { query: { search: texto, limit: 10, esProveedor: a.tipo === 'proveedor' ? 'true' : undefined } })
          if (!r.data.length) return 'Sin resultados.'
          return r.data.map((e: any) => unir(
            `- ${e.name}`, e.isCliente && 'cliente', e.esProveedor && 'proveedor', e.city, e.cuit && `CUIT ${e.cuit}`, `id:${e.id}`,
          )).join('\n') + (r.total > r.data.length ? `\n(+${r.total - r.data.length} más, afiná la búsqueda)` : '')
        }
        case 'contacto': {
          const r = await llamar('GET /api/contactos', { query: { search: texto, limit: 10 } })
          if (!r.data.length) return 'Sin resultados.'
          return r.data.map((c: any) => unir(
            `- ${`${c.firstName ?? ''} ${c.lastName ?? ''}`.trim()}`, c.role, c.empresa?.name && `${c.empresa.name} (empresa:${c.empresa.id})`, c.phone, c.email, `id:${c.id}`,
          )).join('\n')
        }
        case 'usuario': {
          const r = await llamar('GET /api/usuarios')
          const q = texto.toLowerCase()
          const us = r.data.filter((u: any) => u.status === 'ACTIVE' && u.name.toLowerCase().includes(q)).slice(0, 10)
          return us.length ? us.map((u: any) => `- ${u.name} (${u.role}) id:${u.id}`).join('\n') : 'Sin resultados.'
        }
        case 'ticket': {
          const r = await llamar('GET /api/tickets', { query: { search: texto, limit: 10 } })
          if (!r.data.length) return 'Sin resultados.'
          return r.data.map((t: any) => unir(`- #${String(t.number).padStart(4, '0')} ${corto(t.title, 60)}`, t.status, t.empresa?.name, `id:${t.id}`)).join('\n')
        }
      }
      throw new ToolError('Tipo inválido')
    },
  },
  {
    kind: 'lectura',
    name: 'mi_dia',
    title: 'Mi día',
    description: 'Resumen del día: tareas vencidas, agenda, tickets fuera de plazo e indicadores. ver=equipo para el equipo a cargo.',
    props: {
      ver: S.enumDe(['yo', 'equipo']),
      dias: { type: 'integer', minimum: 0, maximum: 14, description: 'Días de agenda hacia adelante (0 = hoy)' },
    },
    async run(a) {
      const hoy = argentinaDayKey()
      const r = await llamar('GET /api/mi-dia/resumen', {
        query: { ver: a.ver === 'equipo' ? 'equipo' : 'yo', desde: hoy, hasta: sumarDias(hoy, Number(a.dias ?? 0)) },
      })
      const i = r.indicadores ?? {}
      const out: string[] = [
        `Hoy ${r.hoy} · vencidas ${i.tareasVencidas ?? 0} · agenda hoy ${i.agendasDelDia ?? 0} · pendientes ${i.actividadesPendientes ?? 0} · contactados ${i.clientesContactados ?? 0} · min. registrados ${i.minutosRegistrados ?? 0} · ventas hoy ${i.ventasConcretadas ?? 0}`,
      ]
      if (r.equipo?.length) {
        out.push('Equipo:')
        for (const p of r.equipo.slice(0, 15)) out.push(`- ${p.user?.name}: vencidas ${p.tareasVencidas} · agenda ${p.agendasDelDia} · contactados ${p.clientesContactados}`)
      }
      if (r.vencidas?.length) {
        out.push(`Vencidas (${r.vencidas.length}):`)
        for (const t of r.vencidas.slice(0, 10)) out.push(`- ${corto(t.title, 70)} · ${t.diasAtraso}d atraso${r.ver === 'equipo' ? ` · ${t.assignedTo?.name}` : ''}${t.empresa ? ` · ${t.empresa.name}` : ''} · id:${t.id}`)
        if (r.vencidas.length > 10) out.push(`(+${r.vencidas.length - 10} más: listar_tareas)`)
      }
      if (r.agenda?.length) {
        out.push(`Agenda (${r.agenda.length}):`)
        for (const t of r.agenda.slice(0, 15)) out.push(`- ${fecha(t.dueDate)} ${corto(t.title, 70)} [${t.status}]${t.empresa ? ` · ${t.empresa.name}` : ''} · id:${t.id}`)
      }
      if (r.ticketsVencidos?.length) {
        out.push(`Tickets fuera de plazo (${r.ticketsVencidos.length}):`)
        for (const t of r.ticketsVencidos.slice(0, 5)) out.push(`- #${String(t.number).padStart(4, '0')} ${corto(t.title, 60)}${t.empresa ? ` · ${t.empresa.name}` : ''} · id:${t.id}`)
      }
      if (r.contactados?.length) out.push(`Contactados hoy: ${r.contactados.slice(0, 10).map((c: any) => c.nombre).join(', ')}`)
      return out.join('\n')
    },
  },
]
