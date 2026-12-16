import { LIMITES, mcpSecret } from './config'
import { hmac, igualSeguro, jsonCanonico, sha256 } from './crypto'
import type { McpContext } from './context'

// Confirmación en dos pasos para todo lo que modifica datos:
//   1) sin `confirmacion` → vista previa, no se guarda nada, devuelve un código.
//   2) con el código → recién ahí se guarda.
// El código está firmado (HMAC) sobre conexión + organización + herramienta +
// los argumentos EXACTOS de la vista previa + vencimiento: si el asistente
// cambia un dato, el código no sirve y hay que volver a mostrar la vista
// previa. No se guarda nada en la base para emitirlo; el uso único lo
// garantiza la auditoría (src/lib/mcp/audit.ts, reservarEscritura).

function firma(secreto: string, ctx: McpContext, herramienta: string, args: Record<string, unknown>, vence: number) {
  const { confirmacion: _omitida, ...resto } = args
  const base = [ctx.conexionId, ctx.org?.id ?? '', herramienta, vence.toString(36), jsonCanonico(resto)].join('|')
  return hmac(secreto, base).slice(0, 22) // 132 bits: corto para gastar pocos tokens, imposible de adivinar
}

export function emitirCodigo(ctx: McpContext, herramienta: string, args: Record<string, unknown>): string {
  const secreto = mcpSecret()
  if (!secreto) throw new Error('MCP_SECRET no configurado')
  const vence = Math.floor(Date.now() / 1000) + LIMITES.confirmacionTtlSeg
  return `${vence.toString(36)}.${firma(secreto, ctx, herramienta, args, vence)}`
}

export type Verificacion = { ok: true; hash: string } | { ok: false; motivo: 'invalido' | 'vencido' }

export function verificarCodigo(ctx: McpContext, herramienta: string, args: Record<string, unknown>, codigo: string): Verificacion {
  const secreto = mcpSecret()
  const m = /^([0-9a-z]{1,10})\.([A-Za-z0-9_-]{22})$/.exec(codigo.trim())
  if (!secreto || !m) return { ok: false, motivo: 'invalido' }
  const vence = parseInt(m[1], 36)
  if (!Number.isFinite(vence)) return { ok: false, motivo: 'invalido' }
  if (!igualSeguro(firma(secreto, ctx, herramienta, args, vence), m[2])) return { ok: false, motivo: 'invalido' }
  if (vence < Math.floor(Date.now() / 1000)) return { ok: false, motivo: 'vencido' }
  return { ok: true, hash: sha256(`${ctx.conexionId}|${codigo.trim()}`) }
}
