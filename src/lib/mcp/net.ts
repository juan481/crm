import { lookup } from 'node:dns/promises'
import https from 'node:https'
import net from 'node:net'

// Descarga de documentos de terceros (metadata CIMD y JWKS de asistentes)
// sin abrir una puerta a SSRF: sólo https al puerto 443, nunca a IPs
// privadas/internas (se valida la IP RESUELTA y se fija para la conexión,
// así un DNS que cambia entre la validación y el pedido no sirve), sin
// redirecciones, con timeout y tope de tamaño.

function ipPrivada(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19))
  }
  const v = ip.toLowerCase()
  if (v.startsWith('::ffff:')) return ipPrivada(v.slice(7))
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') ||
    v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff') || v.startsWith('64:ff9b')
}

export class FetchSeguroError extends Error {}

export async function fetchJsonSeguro(urlStr: string, opts: { maxBytes?: number; timeoutMs?: number } = {}): Promise<unknown> {
  const maxBytes = opts.maxBytes ?? 16 * 1024
  const timeoutMs = opts.timeoutMs ?? 4000
  let url: URL
  try { url = new URL(urlStr) } catch { throw new FetchSeguroError('URL inválida') }
  if (url.protocol !== 'https:' || url.username || url.password) throw new FetchSeguroError('Sólo https sin credenciales')
  if (url.port && url.port !== '443') throw new FetchSeguroError('Puerto no permitido')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (net.isIP(host)) throw new FetchSeguroError('No se aceptan IPs, sólo dominios')

  const direcciones = await lookup(host, { all: true }).catch(() => [])
  if (!direcciones.length) throw new FetchSeguroError('El dominio no resuelve')
  if (direcciones.some((d) => ipPrivada(d.address))) throw new FetchSeguroError('El dominio apunta a una red interna')
  const validadas = direcciones.map((d) => ({ address: d.address, family: d.family }))

  return new Promise((resolve, reject) => {
    const req = https.request({
      host, servername: host, path: `${url.pathname}${url.search}`, method: 'GET', port: 443,
      headers: { accept: 'application/json', 'user-agent': 'JustCRM-OAuth/1.0' },
      // Conectar SÓLO a las IPs ya validadas (evita DNS rebinding). Node 20+
      // pide la resolución con { all: true } (happy eyeballs) y espera una
      // lista; sin eso la conexión falla con "Invalid IP address".
      lookup: (_h, o: any, cb: any) => {
        if (o?.all) cb(null, validadas)
        else cb(null, validadas[0].address, validadas[0].family)
      },
      timeout: timeoutMs,
    }, (res) => {
      if (res.statusCode !== 200) { res.resume(); reject(new FetchSeguroError(`Respuesta ${res.statusCode}`)); return }
      const tipo = String(res.headers['content-type'] ?? '')
      if (!/json/i.test(tipo)) { res.resume(); reject(new FetchSeguroError('No es JSON')); return }
      const partes: Buffer[] = []
      let total = 0
      res.on('data', (c: Buffer) => {
        total += c.length
        if (total > maxBytes) { req.destroy(new FetchSeguroError('Documento demasiado grande')); return }
        partes.push(c)
      })
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(partes).toString('utf8'))) } catch { reject(new FetchSeguroError('JSON inválido')) }
      })
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(new FetchSeguroError('Tiempo agotado')))
    req.on('error', (e: any) => {
      if (!(e instanceof FetchSeguroError)) console.error('[MCP] fetchJsonSeguro', host, e?.code, e?.message)
      reject(e instanceof FetchSeguroError ? e : new FetchSeguroError(`No se pudo descargar (${e?.code ?? 'error de red'})`))
    })
    req.end()
  })
}
