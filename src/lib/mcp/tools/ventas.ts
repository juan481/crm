import { llamar, ToolError } from '../dispatch'
import { corto, fecha, masResultados, plata, unir } from '../format'
import { S, type ToolDef } from './base'
import { empresaNombre } from './nombres'

const ETAPAS = ['LEAD', 'CONTACTADO', 'PROPUESTA', 'NEGOCIACION', 'GANADO', 'PERDIDO'] as const
const ABIERTAS = ['LEAD', 'CONTACTADO', 'PROPUESTA', 'NEGOCIACION']
// Mismas probabilidades por defecto que el tablero (pipeline/page.tsx, STAGES).
const PROB = { LEAD: 10, CONTACTADO: 25, PROPUESTA: 50, NEGOCIACION: 75, GANADO: 100, PERDIDO: 0 } as const

function dias(iso?: string | null) {
  if (!iso) return null
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
}

function lineaDeal(d: any): string {
  const sin = dias(d.lastContactAt)
  return unir(
    `- ${corto(d.title, 70)} [${d.stage}]`, plata(d.amount, d.currency), d.empresa?.name, d.owner?.name,
    d.expectedCloseDate && `cierre ${fecha(d.expectedCloseDate)}`, sin != null && sin >= 3 && `${sin}d sin contacto`,
    `id:${d.id}`,
  )
}

export const herramientasVentas: ToolDef[] = [
  {
    kind: 'lectura',
    name: 'listar_oportunidades',
    title: 'Listar oportunidades',
    description: 'Oportunidades del pipeline. Por defecto las abiertas. Cada rol ve lo mismo que en la app.',
    props: {
      etapa: S.enumDe(['abiertas', ...ETAPAS]),
      empresa_id: S.id,
      texto: S.texto(80, 'filtra por título'),
      de: S.enumDe(['mias', 'todas']),
      pagina: S.pagina,
    },
    async run(a, ctx) {
      const pagina = Number(a.pagina ?? 1)
      const etapa = a.etapa && a.etapa !== 'abiertas' ? a.etapa : undefined
      const filtraLocal = !etapa || !!a.texto
      const r = await llamar('GET /api/deals', {
        query: {
          stage: etapa, empresaId: a.empresa_id, ownerId: a.de === 'mias' ? ctx.user.id : undefined,
          limit: filtraLocal ? 200 : 20, page: filtraLocal ? 1 : pagina,
        },
      })
      let deals = r.data as any[]
      if (!etapa) deals = deals.filter((d) => ABIERTAS.includes(d.stage))
      if (a.texto) { const q = String(a.texto).toLowerCase(); deals = deals.filter((d) => d.title.toLowerCase().includes(q)) }
      const total = filtraLocal ? deals.length : r.total
      const pag = filtraLocal ? deals.slice((pagina - 1) * 20, pagina * 20) : deals
      if (!pag.length) return 'No hay oportunidades con ese filtro.'
      const sumas: Record<string, number> = {}
      for (const d of deals) sumas[d.currency] = (sumas[d.currency] ?? 0) + (d.amount || 0)
      return `Oportunidades (${pag.length} de ${total}) · suma ${Object.entries(sumas).map(([m, v]) => plata(v, m)).join(' · ')}:\n` +
        pag.map(lineaDeal).join('\n') + masResultados(total, pag.length, pagina, 20) +
        (filtraLocal && r.total > 200 ? '\n(filtrado sobre las 200 más recientes; usá etapa o empresa_id para afinar)' : '')
    },
  },
  {
    kind: 'escritura',
    name: 'crear_oportunidad',
    title: 'Crear oportunidad',
    description: 'Crea una oportunidad en el pipeline (dueño: el usuario). Si nace GANADO la empresa queda como cliente.',
    props: {
      titulo: S.texto(200),
      empresa_id: S.id,
      monto: { type: 'number', minimum: 0, maximum: 1e12 },
      moneda: S.moneda,
      etapa: S.enumDe(ETAPAS),
      probabilidad: { type: 'integer', minimum: 0, maximum: 100 },
      cierre_estimado: S.fecha,
      notas: S.texto(4000),
    },
    required: ['titulo'],
    async preview(a, ctx) {
      if (a.monto && !a.moneda) throw new ToolError('Indicá la moneda (ARS o USD) del monto.')
      const empresa = await empresaNombre(ctx, a.empresa_id)
      return [
        `Nueva oportunidad: "${a.titulo}" [${a.etapa ?? 'LEAD'}]`,
        unir(empresa && `Empresa: ${empresa}`, a.monto && plata(a.monto, a.moneda), a.probabilidad != null && `${a.probabilidad}%`, a.cierre_estimado && `cierre ${a.cierre_estimado}`),
        a.etapa === 'GANADO' && 'Nace ganada: la empresa queda marcada como cliente.',
        a.notas && `Notas: ${corto(a.notas, 200)}`,
      ].filter(Boolean).join('\n')
    },
    async ejecutar(a) {
      const r = await llamar('POST /api/deals', {
        json: {
          title: a.titulo, empresaId: a.empresa_id, amount: a.monto ?? 0, currency: a.moneda ?? 'ARS',
          stage: a.etapa, probability: a.probabilidad ?? PROB[(a.etapa ?? 'LEAD') as keyof typeof PROB], expectedCloseDate: a.cierre_estimado, notes: a.notas,
        },
      })
      return { texto: `Oportunidad creada: "${r.data.title}" [${r.data.stage}] · id:${r.data.id}`, entidadId: r.data.id }
    },
  },
  {
    kind: 'escritura',
    name: 'actualizar_oportunidad',
    title: 'Actualizar oportunidad',
    description: 'Mueve de etapa o cambia monto, probabilidad, cierre estimado, título o notas. Pasar a GANADO marca a la empresa como cliente.',
    props: {
      id: S.id,
      etapa: S.enumDe(ETAPAS),
      monto: { type: 'number', minimum: 0, maximum: 1e12 },
      moneda: S.moneda,
      probabilidad: { type: 'integer', minimum: 0, maximum: 100 },
      cierre_estimado: S.fecha,
      titulo: S.texto(200),
      notas: S.texto(4000),
    },
    required: ['id'],
    async preview(a) {
      const { data: d } = await llamar('GET /api/deals/:id', { id: a.id })
      const c: string[] = []
      if (a.etapa && a.etapa !== d.stage) c.push(`etapa ${d.stage} → ${a.etapa}${a.etapa === 'GANADO' ? ' (la empresa queda como cliente)' : ''}`)
      if (a.monto != null || a.moneda) c.push(`monto ${plata(d.amount, d.currency)} → ${plata(a.monto ?? d.amount, a.moneda ?? d.currency)}`)
      if (a.probabilidad != null) c.push(`probabilidad ${d.probability}% → ${a.probabilidad}%`)
      if (a.cierre_estimado) c.push(`cierre ${fecha(d.expectedCloseDate) || '—'} → ${a.cierre_estimado}`)
      if (a.titulo) c.push(`título → "${a.titulo}"`)
      if (a.notas) c.push(`notas → ${corto(a.notas, 120)}`)
      if (!c.length) throw new ToolError('No hay cambios respecto de la oportunidad actual.')
      return `Oportunidad "${corto(d.title, 80)}"${d.empresa ? ` (${d.empresa.name})` : ''}:\n- ${c.join('\n- ')}`
    },
    async ejecutar(a) {
      const body: Record<string, unknown> = {}
      if (a.etapa) {
        // Igual que el tablero del Pipeline: probabilidad por etapa (salvo que
        // venga explícita), closedAt al cerrar y limpio al reabrir.
        body.stage = a.etapa
        body.probability = PROB[a.etapa as keyof typeof PROB]
        body.closedAt = a.etapa === 'GANADO' || a.etapa === 'PERDIDO' ? new Date().toISOString() : null
      }
      if (a.monto != null) body.amount = a.monto
      if (a.moneda) body.currency = a.moneda
      if (a.probabilidad != null) body.probability = a.probabilidad
      if (a.cierre_estimado) body.expectedCloseDate = a.cierre_estimado
      if (a.titulo) body.title = a.titulo
      if (a.notas) body.notes = a.notas
      const r = await llamar('PATCH /api/deals/:id', { id: a.id, json: body })
      return { texto: `Oportunidad actualizada: "${corto(r.data.title, 80)}" [${r.data.stage}] ${plata(r.data.amount, r.data.currency)}`, entidadId: a.id }
    },
  },
]
