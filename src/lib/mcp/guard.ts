import type { NextRequest } from 'next/server'
import { getClientIp } from '@/lib/rate-limit'

// Primera barrera contra ráfagas: contador por clave en la memoria de la
// instancia. No es global (cada instancia serverless tiene el suyo), pero
// corta el grueso de un flood antes de tocar la base, que es lo que de
// verdad puede caerse. El límite real y global es el de la base
// (src/lib/mcp/session.ts).

type Ventana = { inicio: number; cuenta: number }
const MAX_CLAVES = 20_000

const g = globalThis as unknown as { __justcrmMcpGuard?: Map<string, Ventana>; __justcrmMcpBloqueos?: Map<string, number> }
const ventanas = (g.__justcrmMcpGuard ??= new Map<string, Ventana>())
const bloqueos = (g.__justcrmMcpBloqueos ??= new Map<string, number>())

function podar(mapa: Map<string, unknown>) {
  if (mapa.size <= MAX_CLAVES) return
  // Map conserva el orden de inserción: se van las más viejas.
  const sobran = mapa.size - MAX_CLAVES + 1000
  let i = 0
  for (const k of Array.from(mapa.keys())) { if (i++ >= sobran) break; mapa.delete(k) }
}

/** true = pasó; false = superó `max` pedidos en la ventana de `ventanaMs`. */
export function permitir(clave: string, max: number, ventanaMs = 60_000): boolean {
  const ahora = Date.now()
  const v = ventanas.get(clave)
  if (!v || ahora - v.inicio >= ventanaMs) {
    ventanas.delete(clave)
    ventanas.set(clave, { inicio: ahora, cuenta: 1 })
    podar(ventanas)
    return true
  }
  v.cuenta++
  return v.cuenta <= max
}

/** Recordar en memoria que un token está frenado (429) hasta `hasta` (ms). */
export function bloquear(clave: string, hasta: number) {
  bloqueos.set(clave, hasta)
  podar(bloqueos)
}

export function bloqueadoHasta(clave: string): number | null {
  const h = bloqueos.get(clave)
  if (!h) return null
  if (h <= Date.now()) { bloqueos.delete(clave); return null }
  return h
}

export function ipDe(req: NextRequest): string {
  return getClientIp(req)
}

/** Lee el body con tope de bytes sin confiar en Content-Length. null = se pasó. */
export async function leerBodyLimitado(req: Request, maxBytes: number): Promise<string | null> {
  const declarado = Number(req.headers.get('content-length') ?? '0')
  if (declarado > maxBytes) return null
  if (!req.body) return ''
  const reader = req.body.getReader()
  const partes: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) { await reader.cancel().catch(() => {}); return null }
    partes.push(value)
  }
  return Buffer.concat(partes.map((p) => Buffer.from(p))).toString('utf8')
}
