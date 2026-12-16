import { NextRequest } from 'next/server'
import { LIMITES, mcpBaseUrl } from './config'

// Las herramientas del MCP no reimplementan nada: llaman, en el mismo
// proceso, a las MISMAS rutas de API que usa la pantalla. getCurrentUser()
// devuelve la identidad del asistente (ver src/lib/mcp/context.ts), así que
// cada permiso, validación, historial, aviso por mail y webhook se dispara
// igual que si la persona lo hubiera hecho desde el CRM.
//
// Lista CERRADA: sólo estas rutas y métodos. No hay ningún DELETE — desde un
// asistente no se puede borrar nada.

import * as tareas from '@/app/api/tareas/route'
import * as tarea from '@/app/api/tareas/[id]/route'
import * as tareaComentarios from '@/app/api/tareas/[id]/comments/route'
import * as miDia from '@/app/api/mi-dia/resumen/route'
import * as empresas from '@/app/api/empresas/route'
import * as empresa from '@/app/api/empresas/[id]/route'
import * as empresaNotas from '@/app/api/empresas/[id]/notas/route'
import * as contactos from '@/app/api/contactos/route'
import * as usuarios from '@/app/api/usuarios/route'
import * as deals from '@/app/api/deals/route'
import * as deal from '@/app/api/deals/[id]/route'
import * as invoices from '@/app/api/invoices/route'
import * as invoicePagos from '@/app/api/invoices/[id]/pagos/route'
import * as cuentaCorriente from '@/app/api/cuenta-corriente/route'
import * as gastos from '@/app/api/gastos/route'
import * as comprasPorPagar from '@/app/api/compras/por-pagar/route'
import * as compra from '@/app/api/compras/[id]/route'
import * as compraPagos from '@/app/api/compras/[id]/pagos/route'
import * as tickets from '@/app/api/tickets/route'
import * as ticket from '@/app/api/tickets/[id]/route'
import * as ticketMensajes from '@/app/api/tickets/[id]/messages/route'

type Handler = (req: NextRequest, ctx: { params: Record<string, string> }) => Promise<Response>
const h = (fn: unknown) => fn as Handler

const RUTAS = {
  'GET /api/tareas':                 { path: '/api/tareas',                     fn: h(tareas.GET) },
  'POST /api/tareas':                { path: '/api/tareas',                     fn: h(tareas.POST) },
  'GET /api/tareas/:id':             { path: '/api/tareas/:id',                 fn: h(tarea.GET) },
  'PATCH /api/tareas/:id':           { path: '/api/tareas/:id',                 fn: h(tarea.PATCH) },
  'POST /api/tareas/:id/comments':   { path: '/api/tareas/:id/comments',        fn: h(tareaComentarios.POST) },
  'GET /api/mi-dia/resumen':         { path: '/api/mi-dia/resumen',             fn: h(miDia.GET) },
  'GET /api/empresas':               { path: '/api/empresas',                   fn: h(empresas.GET) },
  'POST /api/empresas':              { path: '/api/empresas',                   fn: h(empresas.POST) },
  'GET /api/empresas/:id':           { path: '/api/empresas/:id',               fn: h(empresa.GET) },
  'GET /api/empresas/:id/notas':     { path: '/api/empresas/:id/notas',         fn: h(empresaNotas.GET) },
  'POST /api/empresas/:id/notas':    { path: '/api/empresas/:id/notas',         fn: h(empresaNotas.POST) },
  'GET /api/contactos':              { path: '/api/contactos',                  fn: h(contactos.GET) },
  'GET /api/usuarios':               { path: '/api/usuarios',                   fn: h(usuarios.GET) },
  'GET /api/deals':                  { path: '/api/deals',                      fn: h(deals.GET) },
  'POST /api/deals':                 { path: '/api/deals',                      fn: h(deals.POST) },
  'GET /api/deals/:id':              { path: '/api/deals/:id',                  fn: h(deal.GET) },
  'PATCH /api/deals/:id':            { path: '/api/deals/:id',                  fn: h(deal.PATCH) },
  'GET /api/invoices':               { path: '/api/invoices',                   fn: h(invoices.GET) },
  'POST /api/invoices':              { path: '/api/invoices',                   fn: h(invoices.POST) },
  'GET /api/invoices/:id/pagos':     { path: '/api/invoices/:id/pagos',         fn: h(invoicePagos.GET) },
  'POST /api/invoices/:id/pagos':    { path: '/api/invoices/:id/pagos',         fn: h(invoicePagos.POST) },
  'GET /api/cuenta-corriente':       { path: '/api/cuenta-corriente',           fn: h(cuentaCorriente.GET) },
  'GET /api/gastos':                 { path: '/api/gastos',                     fn: h(gastos.GET) },
  'POST /api/gastos':                { path: '/api/gastos',                     fn: h(gastos.POST) },
  'GET /api/compras/por-pagar':      { path: '/api/compras/por-pagar',          fn: h(comprasPorPagar.GET) },
  'GET /api/compras/:id':            { path: '/api/compras/:id',                fn: h(compra.GET) },
  'POST /api/compras/:id/pagos':     { path: '/api/compras/:id/pagos',          fn: h(compraPagos.POST) },
  'GET /api/tickets':                { path: '/api/tickets',                    fn: h(tickets.GET) },
  'POST /api/tickets':               { path: '/api/tickets',                    fn: h(tickets.POST) },
  'GET /api/tickets/:id':            { path: '/api/tickets/:id',                fn: h(ticket.GET) },
  'PATCH /api/tickets/:id':          { path: '/api/tickets/:id',                fn: h(ticket.PATCH) },
  'POST /api/tickets/:id/messages':  { path: '/api/tickets/:id/messages',       fn: h(ticketMensajes.POST) },
} as const

export type Ruta = keyof typeof RUTAS

/** Error que se le muestra al asistente tal cual (mensaje de la app). */
export class ToolError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/

export interface Opciones {
  id?: string
  query?: Record<string, string | number | boolean | null | undefined>
  json?: unknown
  form?: Record<string, string | null | undefined>
}

/** Llama a una ruta de la lista y devuelve su JSON; un 4xx/5xx lanza ToolError con el mensaje de la app. */
export async function llamar<T = any>(ruta: Ruta, op: Opciones = {}): Promise<T> {
  const def = RUTAS[ruta]
  const metodo = ruta.split(' ')[0]
  let path: string = def.path
  const params: Record<string, string> = {}
  if (path.includes(':id')) {
    if (!op.id || !ID_RE.test(op.id)) throw new ToolError('Id inválido')
    path = path.replace(':id', encodeURIComponent(op.id))
    params.id = op.id
  }

  const url = new URL(path, mcpBaseUrl())
  for (const [k, v] of Object.entries(op.query ?? {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v))
  }

  let body: BodyInit | undefined
  const headers: Record<string, string> = {}
  if (op.form) {
    const fd = new FormData()
    for (const [k, v] of Object.entries(op.form)) if (v != null) fd.set(k, v)
    body = fd
  } else if (op.json !== undefined) {
    body = JSON.stringify(op.json)
    headers['content-type'] = 'application/json'
  }

  const req = new NextRequest(url, { method: metodo, headers, body })
  let timer: ReturnType<typeof setTimeout> | undefined
  const limite = new Promise<never>((_, rej) => {
    timer = setTimeout(() => rej(new ToolError('La operación tardó demasiado. Probá de nuevo en un rato.', 504)), LIMITES.toolTimeoutMs)
  })
  let res: Response
  try {
    res = await Promise.race([def.fn(req, { params }), limite])
  } finally {
    clearTimeout(timer)
  }

  const data: any = await res.json().catch(() => null)
  if (!res.ok) {
    const msg = typeof data?.error === 'string' ? data.error : `Error ${res.status}`
    if (res.status === 401) throw new ToolError('Sesión inválida. Volvé a conectar el asistente.', 401)
    if (res.status === 403) throw new ToolError(`${msg}: tu usuario no tiene permiso para esto en esta organización.`, 403)
    throw new ToolError(msg, res.status)
  }
  return data as T
}
