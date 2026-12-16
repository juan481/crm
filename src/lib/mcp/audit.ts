import { waitUntil } from '@vercel/functions'
import { prisma } from '@/lib/db'
import { corto } from './format'
import type { McpContext } from './context'

export type TipoActividad = 'lectura' | 'vista_previa' | 'escritura' | 'rechazo'

interface Entrada {
  herramienta: string
  tipo: TipoActividad
  ok: boolean
  resumen?: string | null
  entidadId?: string | null
}

function fila(ctx: McpContext, e: Entrada) {
  return {
    conexionId: ctx.conexionId,
    userId: ctx.user.id,
    organizationId: ctx.org?.id ?? null,
    asistente: ctx.asistente,
    herramienta: e.herramienta,
    tipo: e.tipo,
    ok: e.ok,
    resumen: e.resumen ? corto(e.resumen, 300) : null,
    entidadId: e.entidadId ?? null,
    ip: ctx.ip,
  }
}

/** Registro en segundo plano (lecturas, vistas previas, rechazos): no suma latencia. */
export function registrar(ctx: McpContext, e: Entrada) {
  waitUntil(
    prisma.mcpActividad.create({ data: fila(ctx, e) })
      .then(() => undefined)
      .catch((err) => console.error('[MCP AUDIT]', err)),
  )
}

/**
 * Escrituras: la fila se crea ANTES de ejecutar, con el hash del código de
 * confirmación como clave única. Si el asistente repite la misma
 * confirmación (reintento, loop), la segunda falla acá y no se ejecuta dos
 * veces (ej. un cobro duplicado). Devuelve el id de la fila, o null si ese
 * código ya se usó.
 */
export async function reservarEscritura(ctx: McpContext, herramienta: string, confirmacionHash: string, resumen: string): Promise<string | null> {
  try {
    const r = await prisma.mcpActividad.create({
      data: { ...fila(ctx, { herramienta, tipo: 'escritura', ok: false, resumen }), confirmacion: confirmacionHash },
      select: { id: true },
    })
    return r.id
  } catch (err: any) {
    if (err?.code === 'P2002') return null
    throw err
  }
}

export async function cerrarEscritura(id: string, ok: boolean, resumen: string, entidadId?: string | null) {
  await prisma.mcpActividad.update({
    where: { id },
    data: { ok, resumen: corto(resumen, 300), entidadId: entidadId ?? null },
  }).catch((err) => console.error('[MCP AUDIT cerrar]', err))
}
