// Formato de respuestas para asistentes: texto plano, una línea por
// registro, sólo lo necesario. Menos tokens = más barato y más rápido.

/** 'YYYY-MM-DD' de un ISO/Date (o '' si no hay). */
export function fecha(v: string | Date | null | undefined): string {
  if (!v) return ''
  const s = typeof v === 'string' ? v : v.toISOString()
  return s.slice(0, 10)
}

const nf = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 })
export function plata(monto: number | null | undefined, moneda?: string | null): string {
  return `${moneda || ''} ${nf.format(Number(monto) || 0)}`.trim()
}

/** { ARS: 100, USD: 5 } → "ARS 100 · USD 5" (o "0"). */
export function porMoneda(m: Record<string, number> | null | undefined): string {
  const partes = Object.entries(m ?? {}).filter(([, v]) => Math.abs(v) >= 0.005).map(([k, v]) => plata(v, k))
  return partes.length ? partes.join(' · ') : '0'
}

export function corto(s: string | null | undefined, max = 120): string {
  const t = (s ?? '').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** Une partes no vacías con " · ". */
export const unir = (...p: (string | false | null | undefined)[]) => p.filter(Boolean).join(' · ')

/** Pie de lista: "(+N más, pagina=2)" cuando hay más resultados. */
export function masResultados(total: number, mostrados: number, pagina: number, porPagina: number): string {
  const resto = total - ((pagina - 1) * porPagina + mostrados)
  return resto > 0 ? `\n(+${resto} más · pagina=${pagina + 1})` : ''
}

/** Recorta la respuesta final a un máximo de caracteres. */
export function recortar(texto: string, max: number): string {
  return texto.length > max ? `${texto.slice(0, max - 40)}\n…(respuesta recortada, filtrá más)` : texto
}

export const numeroFactura = (inv: { id: string; numeroInterno?: string | null }) =>
  inv.numeroInterno || `#${inv.id.slice(-6).toUpperCase()}`
