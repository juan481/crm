import { prisma } from '@/lib/db'
import { LIMITES, MCP_SCOPE, mcpResource } from './config'
import { challengeValido, formatoValido, nuevoToken, pkceOk, sha256 } from './crypto'
import { OAuthError } from './oauth-clients'
import { orgsDeUsuario } from './session'

/** resource (RFC 8707): ausente = el MCP; si viene, tiene que ser el nuestro. */
export function resourceValido(resource: string | null | undefined): string {
  if (!resource) return mcpResource()
  const r = resource.trim().replace(/\/+$/, '').toLowerCase()
  if (r !== mcpResource()) throw new OAuthError('invalid_target', 'resource no corresponde a este servidor')
  return mcpResource()
}

export async function conexionesActivas(userId: string) {
  return prisma.mcpConexion.count({ where: { userId, revokedAt: null, refreshExpiresAt: { gt: new Date() } } })
}

export async function crearCodigo(p: {
  clienteId: string; userId: string; redirectUri: string; codeChallenge: string; resource: string
}): Promise<string> {
  if (!challengeValido(p.codeChallenge)) throw new OAuthError('invalid_request', 'code_challenge inválido')
  const codigo = nuevoToken('codigo')
  await prisma.mcpCodigo.create({
    data: {
      codeHash: sha256(codigo), clienteId: p.clienteId, userId: p.userId, redirectUri: p.redirectUri,
      codeChallenge: p.codeChallenge, resource: p.resource, scope: MCP_SCOPE,
      expiresAt: new Date(Date.now() + LIMITES.codigoTtlSeg * 1000),
    },
  })
  return codigo
}

function respuestaTokens(access: string, refresh: string) {
  return {
    access_token: access,
    token_type: 'Bearer',
    expires_in: LIMITES.accessTtlSeg,
    refresh_token: refresh,
    scope: MCP_SCOPE,
  }
}

const venceAccess = () => new Date(Date.now() + LIMITES.accessTtlSeg * 1000)
const venceRefresh = () => new Date(Date.now() + LIMITES.refreshTtlDias * 86_400_000)

async function usuarioHabilitado(userId: string) {
  const d = await orgsDeUsuario(userId)
  if (!d || !d.orgs.length) throw new OAuthError('invalid_grant', 'El usuario ya no tiene acceso al CRM')
}

/** authorization_code → conexión nueva. El código se marca usado de forma atómica. */
export async function canjearCodigo(p: {
  codigo: string | null; clienteId: string; redirectUri: string | null; verifier: string | null; resource: string | null; asistente: string
}) {
  if (!formatoValido('codigo', p.codigo)) throw new OAuthError('invalid_grant', 'Código inválido')
  const c = await prisma.mcpCodigo.findUnique({ where: { codeHash: sha256(p.codigo) } })
  if (!c || c.clienteId !== p.clienteId) throw new OAuthError('invalid_grant', 'Código inválido')

  // Reuso de un código ya canjeado = posible robo: se revoca lo que generó.
  const marcado = await prisma.mcpCodigo.updateMany({ where: { id: c.id, usedAt: null }, data: { usedAt: new Date() } })
  if (marcado.count === 0) {
    if (c.conexionId) await revocarConexion(c.conexionId, null, 'Código de autorización reutilizado')
    throw new OAuthError('invalid_grant', 'Código ya utilizado')
  }
  if (c.expiresAt.getTime() < Date.now()) throw new OAuthError('invalid_grant', 'Código vencido')
  if (!p.redirectUri || p.redirectUri !== c.redirectUri) throw new OAuthError('invalid_grant', 'redirect_uri no coincide')
  if (!pkceOk(p.verifier, c.codeChallenge)) throw new OAuthError('invalid_grant', 'code_verifier inválido')
  if (p.resource && resourceValido(p.resource) !== c.resource) throw new OAuthError('invalid_target', 'resource no coincide')

  await usuarioHabilitado(c.userId)
  if (await conexionesActivas(c.userId) >= LIMITES.conexionesPorUsuario) {
    throw new OAuthError('invalid_grant', `Máximo ${LIMITES.conexionesPorUsuario} asistentes conectados. Revocá alguno en el CRM (Asistentes IA).`)
  }

  const access = nuevoToken('access')
  const refresh = nuevoToken('refresh')
  const conexion = await prisma.mcpConexion.create({
    data: {
      clienteId: c.clienteId, userId: c.userId, asistente: p.asistente, scope: c.scope, resource: c.resource,
      accessTokenHash: sha256(access), accessExpiresAt: venceAccess(),
      refreshTokenHash: sha256(refresh), refreshExpiresAt: venceRefresh(),
    },
    select: { id: true },
  })
  await prisma.mcpCodigo.update({ where: { id: c.id }, data: { conexionId: conexion.id } })
  // Limpieza oportunista de códigos viejos (vencidos hace más de un día).
  prisma.mcpCodigo.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 86_400_000) } } }).catch(() => {})
  return respuestaTokens(access, refresh)
}

/** refresh_token → tokens nuevos (rotación). Un refresh viejo reusado revoca la conexión. */
export async function rotar(p: { refresh: string | null; clienteId: string; resource: string | null }) {
  if (!formatoValido('refresh', p.refresh)) throw new OAuthError('invalid_grant', 'refresh_token inválido')
  if (p.resource) resourceValido(p.resource)
  const hash = sha256(p.refresh)
  const con = await prisma.mcpConexion.findUnique({ where: { refreshTokenHash: hash } })

  if (!con) {
    const vieja = await prisma.mcpConexion.findUnique({ where: { prevRefreshHash: hash } })
    if (vieja && !vieja.revokedAt) {
      const enGracia = vieja.rotadoAt && Date.now() - vieja.rotadoAt.getTime() < LIMITES.refreshGraciaSeg * 1000
      if (!enGracia) await revocarConexion(vieja.id, null, 'Refresh token reutilizado (posible robo)')
    }
    throw new OAuthError('invalid_grant', 'refresh_token inválido')
  }
  if (con.clienteId !== p.clienteId) throw new OAuthError('invalid_grant', 'refresh_token de otro cliente')
  if (con.revokedAt || con.refreshExpiresAt.getTime() < Date.now()) throw new OAuthError('invalid_grant', 'Conexión revocada o vencida')
  await usuarioHabilitado(con.userId)

  const access = nuevoToken('access')
  const refresh = nuevoToken('refresh')
  const r = await prisma.mcpConexion.updateMany({
    where: { id: con.id, refreshTokenHash: hash, revokedAt: null },
    data: {
      accessTokenHash: sha256(access), accessExpiresAt: venceAccess(),
      refreshTokenHash: sha256(refresh), refreshExpiresAt: venceRefresh(),
      prevRefreshHash: hash, rotadoAt: new Date(),
    },
  })
  if (r.count === 0) throw new OAuthError('invalid_grant', 'refresh_token ya rotado')
  return respuestaTokens(access, refresh)
}

export async function revocarConexion(id: string, porUserId: string | null, motivo: string) {
  await prisma.mcpConexion.updateMany({
    where: { id, revokedAt: null },
    data: { revokedAt: new Date(), revokedById: porUserId, revokedMotivo: motivo.slice(0, 200) },
  })
}

/** RFC 7009: revoca por access o refresh token (del mismo cliente). */
export async function revocarPorToken(token: string | null, clienteId: string) {
  if (!token) return
  const hash = sha256(token)
  const con = await prisma.mcpConexion.findFirst({
    where: { clienteId, OR: [{ accessTokenHash: hash }, { refreshTokenHash: hash }] },
    select: { id: true },
  })
  if (con) await revocarConexion(con.id, null, 'Revocada por el asistente')
}
