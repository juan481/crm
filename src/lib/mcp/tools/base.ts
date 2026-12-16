import { fromJsonSchema, type McpServer } from '@modelcontextprotocol/server'
import { getMcpContext, type McpContext, type McpOrg } from '../context'
import { LIMITES } from '../config'
import { ToolError } from '../dispatch'
import { recortar } from '../format'
import { registrar, reservarEscritura, cerrarEscritura } from '../audit'
import { emitirCodigo, verificarCodigo } from '../confirm'
import { contarEscritura } from '../session'

// Marco común de todas las herramientas. Cada una declara su esquema (JSON
// Schema, con topes de largo para que nadie mande megas) y su lógica; acá se
// aplican las reglas que no se negocian:
//   - organización resuelta antes de leer o escribir,
//   - escrituras en dos pasos (vista previa → confirmación firmada),
//   - una confirmación se ejecuta una sola vez,
//   - tope de escrituras por conexión,
//   - todo queda en la auditoría (McpActividad),
//   - respuestas cortas.

export type CtxOrg = McpContext & { org: McpOrg }
type Args = Record<string, any>
type Props = Record<string, Record<string, unknown>>

interface Comun {
  name: string
  title: string
  description: string
  props?: Props
  required?: string[]
}
export interface ToolContexto extends Comun { kind: 'contexto'; modifica?: boolean; run(args: Args, ctx: McpContext): Promise<string> }
export interface ToolLectura extends Comun { kind: 'lectura'; run(args: Args, ctx: CtxOrg): Promise<string> }
export interface ToolEscritura extends Comun {
  kind: 'escritura'
  /** true si además avisa a alguien fuera del CRM (mail al cliente). */
  externo?: boolean
  preview(args: Args, ctx: CtxOrg): Promise<string>
  ejecutar(args: Args, ctx: CtxOrg): Promise<{ texto: string; entidadId?: string | null }>
}
export type ToolDef = ToolContexto | ToolLectura | ToolEscritura

// Piezas de esquema reutilizables.
export const S = {
  id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$' },
  fecha: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'AAAA-MM-DD' },
  mes: { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$', description: 'AAAA-MM' },
  texto: (max: number, description?: string) => ({ type: 'string', minLength: 1, maxLength: max, ...(description && { description }) }),
  pagina: { type: 'integer', minimum: 1, maximum: 50 },
  monto: { type: 'number', exclusiveMinimum: 0, maximum: 1e12 },
  moneda: { type: 'string', enum: ['ARS', 'USD'] },
  enumDe: (valores: readonly string[], description?: string) => ({ type: 'string', enum: [...valores], ...(description && { description }) }),
}

const CONFIRMACION = {
  type: 'string', maxLength: 40,
  description: 'Código que devuelve la vista previa. Mandalo SOLO después de que el usuario diga que sí.',
}

function texto(t: string, isError = false) {
  return { content: [{ type: 'text' as const, text: recortar(t, LIMITES.respuestaMaxChars) }], ...(isError && { isError: true }) }
}

export function textoElegirOrg(ctx: McpContext): string {
  const lista = ctx.orgs.map((o, i) => `${i + 1}) ${o.name} [${o.id}]`).join('\n')
  return `Tu usuario tiene acceso a varias organizaciones. Antes de leer o guardar nada, PREGUNTALE AL USUARIO en cuál quiere trabajar (no elijas vos):\n${lista}\nDespués llamá a elegir_organizacion con la que diga.`
}

export function registrarHerramienta(server: McpServer, def: ToolDef) {
  const props: Props = { ...(def.props ?? {}) }
  if (def.kind === 'escritura') props.confirmacion = CONFIRMACION
  const schema = { type: 'object', properties: props, required: def.required ?? [], additionalProperties: false }

  const annotations = def.kind === 'lectura'
    ? { readOnlyHint: true, openWorldHint: false }
    : def.kind === 'contexto'
      ? (def.modifica ? { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } : { readOnlyHint: true, openWorldHint: false })
      : { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: !!def.externo }

  server.registerTool(def.name, {
    title: def.title,
    description: def.description,
    inputSchema: fromJsonSchema(schema as any),
    annotations,
  }, async (rawArgs: unknown) => {
    const ctx = getMcpContext()
    if (!ctx) return texto('Sesión inválida.', true)
    const args = (rawArgs ?? {}) as Args
    const ahora = Date.now()

    try {
      if (def.kind === 'contexto') {
        const r = await def.run(args, ctx)
        if (def.modifica) registrar(ctx, { herramienta: def.name, tipo: 'escritura', ok: true, resumen: r })
        return texto(r)
      }

      if (!ctx.org) {
        registrar(ctx, { herramienta: def.name, tipo: 'rechazo', ok: false, resumen: 'Falta elegir organización' })
        return texto(textoElegirOrg(ctx), true)
      }
      const c = ctx as CtxOrg

      if (def.kind === 'lectura') {
        const r = await def.run(args, c)
        registrar(ctx, { herramienta: def.name, tipo: 'lectura', ok: true, resumen: `${Date.now() - ahora}ms` })
        return texto(r)
      }

      // Escritura, paso 1: vista previa (no se guarda nada).
      const codigo = typeof args.confirmacion === 'string' ? args.confirmacion : ''
      if (!codigo) {
        const resumen = await def.preview(args, c)
        const cod = emitirCodigo(c, def.name, args)
        registrar(ctx, { herramienta: def.name, tipo: 'vista_previa', ok: true, resumen })
        return texto(
          `VISTA PREVIA — todavía NO se guardó nada · Organización: ${c.org.name}\n${resumen}\n\n` +
          `Mostrale esto al usuario y preguntale si confirma. Solo si dice que sí, llamá de nuevo a ${def.name} con exactamente los mismos datos y confirmacion="${cod}". Si cambia algo, llamá sin confirmacion para una nueva vista previa.`,
        )
      }

      // Paso 2: confirmación.
      const v = verificarCodigo(c, def.name, args, codigo)
      if (!v.ok) {
        registrar(ctx, { herramienta: def.name, tipo: 'rechazo', ok: false, resumen: `Confirmación ${v.motivo}` })
        return texto(v.motivo === 'vencido'
          ? 'El código de confirmación venció (10 minutos). Pedí una nueva vista previa llamando sin confirmacion.'
          : 'Código de confirmación inválido o los datos cambiaron desde la vista previa. Llamá sin confirmacion para una nueva vista previa y mostrásela al usuario.', true)
      }
      if (!(await contarEscritura(c.conexionId))) {
        registrar(ctx, { herramienta: def.name, tipo: 'rechazo', ok: false, resumen: 'Tope de escrituras' })
        return texto(`Se alcanzó el máximo de ${LIMITES.escriturasPor10Min} cambios cada 10 minutos para esta conexión. Esperá unos minutos.`, true)
      }
      const reserva = await reservarEscritura(c, def.name, v.hash, 'en curso')
      if (!reserva) return texto('Esa confirmación ya se usó: la acción ya se ejecutó una vez. No la repitas.', true)

      try {
        const r = await def.ejecutar(args, c)
        await cerrarEscritura(reserva, true, r.texto, r.entidadId)
        return texto(`${r.texto} · ${c.org.name}`)
      } catch (e) {
        await cerrarEscritura(reserva, false, e instanceof Error ? e.message : 'Error')
        throw e
      }
    } catch (e) {
      const msg = e instanceof ToolError ? e.message : 'Error interno del CRM. Probá de nuevo más tarde.'
      if (!(e instanceof ToolError)) console.error(`[MCP TOOL ${def.name}]`, e)
      registrar(ctx, { herramienta: def.name, tipo: 'rechazo', ok: false, resumen: msg })
      return texto(msg, true)
    }
  })
}
