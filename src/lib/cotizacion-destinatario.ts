// Destinatario de una cotización — pedido de Abba (Seba, reunión de dic.
// 2026, punto "Cotizador y Pipeline", prioridad crítica).
//
// Antes se podía guardar una cotización a un destinatario suelto ("Email
// directo", o un contacto particular sin empresa): quedaba huérfana, la
// oportunidad de Pipeline nacía sin cliente y después había que entrar a
// Cotizaciones a completar las relaciones a mano. A dic. 2026: 27 de 102
// cotizaciones de Abba sin empresa. Además se cotizaba a nombre de la propia
// empresa ("ABBA SEGURIDAD", 29 cotizaciones) como comodín.
//
// Regla nueva: TODA cotización queda atada a una Empresa real de la org
// (persona jurídica o consumidor final — el modelo ya distingue los dos con
// Empresa.tipoCliente) y, cuando se puede, a un contacto del directorio.
// Este módulo resuelve eso del lado del servidor; el cliente nunca decide
// solo si algo existe o no.

export type NuevoClienteInput = {
  tipo: 'PARTICULAR' | 'EMPRESA'
  empresaNombre?: string | null
  firstName: string
  lastName?: string | null
  email?: string | null
  phone?: string | null
}

export type DestinatarioInput = {
  empresaId?: string | null
  contactoId?: string | null
  nuevoCliente?: NuevoClienteInput | null
  recipientEmail?: string | null
  recipientName?: string | null
}

export type DestinatarioOk = {
  ok: true
  empresaId: string
  empresaNombre: string
  contactoId: string | null
  empresaCreada: boolean
  contactoCreado: boolean
}
export type DestinatarioError = { ok: false; error: string; status: number }

const SUFIJOS_SOCIETARIOS = /\b(s\s?r\s?l|s\s?a\s?s|s\s?a\s?u|s\s?a|s\s?h|s\s?c\s?a|sociedad anonima|sociedad de responsabilidad limitada|ltda|inc|llc)\b/g

/** Nombre de empresa comparable: sin tildes, mayúsculas, puntuación ni
 *  sufijo societario. "ABBA SEGURIDAD S.R.L." === "Abba Seguridad". */
export function normalizarNombreEmpresa(nombre: string): string {
  return nombre
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[.,;:'"()\-_/\\]/g, ' ')
    .replace(SUFIJOS_SOCIETARIOS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** ¿Esta empresa es la propia organización? (no se puede cotizar a sí misma
 *  como si fuera un cliente — el "ABBA SEGURIDAD" comodín). */
export function esEmpresaPropia(nombreEmpresa: string, org: { name?: string | null; crmName?: string | null }): boolean {
  const n = normalizarNombreEmpresa(nombreEmpresa)
  if (!n) return false
  return [org.name, org.crmName]
    .filter((x): x is string => !!x && !!x.trim())
    .some(o => normalizarNombreEmpresa(o) === n)
}

const NOMBRE_GENERICO = /^(sin nombre|cliente( sin nombre| nuevo)?|consumidor final( \d+)?|particular|desconocido|n\/?a|varios|prueba|test)$/i

/** Separa "Juan Cruz Pérez" en nombre / apellido (todo lo que sigue a la
 *  primera palabra) para crear el contacto cuando sólo hay un nombre suelto. */
function partirNombre(completo: string): { firstName: string; lastName: string } {
  const partes = completo.trim().split(/\s+/)
  return { firstName: partes[0] ?? '', lastName: partes.slice(1).join(' ') }
}

/** Busca una Empresa de la org cuyo nombre normalizado coincida — evita el
 *  duplicado "Ocrl International SRL" / "OCRL INTERNATIONAL S.R.L.". */
export async function buscarEmpresaPorNombre(db: any, orgId: string, nombre: string): Promise<{ id: string; name: string } | null> {
  const objetivo = normalizarNombreEmpresa(nombre)
  if (!objetivo) return null
  // Prefiltro por la palabra más larga (con tilde o sin tilde, insensible a
  // mayúsculas) — la comparación fina se hace en memoria con el normalizado.
  const palabra = objetivo.split(' ').sort((a, b) => b.length - a.length)[0]
  const candidatas = await db.empresa.findMany({
    where: { organizationId: orgId, name: { contains: palabra, mode: 'insensitive' } },
    select: { id: true, name: true },
    take: 200,
  })
  return candidatas.find((e: { name: string }) => normalizarNombreEmpresa(e.name) === objetivo) ?? null
}

async function buscarContactoPorEmail(db: any, orgId: string, email: string, empresaId?: string | null) {
  // take 2: un mail compartido por varios contactos es un mail de relleno
  // ("sin@mail.com", caso real de Abba) — sólo se reusa si el match es único.
  const encontrados = await db.directorioContacto.findMany({
    where: { organizationId: orgId, email: { equals: email, mode: 'insensitive' }, ...(empresaId ? { empresaId } : {}) },
    select: { id: true, empresaId: true },
    take: 2,
  })
  return encontrados.length === 1 ? encontrados[0] as { id: string; empresaId: string | null } : null
}

async function asegurarContactoEnEmpresa(
  db: any, orgId: string, empresaId: string,
  datos: { firstName: string; lastName: string; email?: string | null; phone?: string | null },
): Promise<{ id: string; creado: boolean } | null> {
  const email = datos.email?.trim().toLowerCase() || null
  if (email) {
    const porMail = await buscarContactoPorEmail(db, orgId, email)
    if (porMail) {
      if (!porMail.empresaId) await db.directorioContacto.update({ where: { id: porMail.id }, data: { empresaId } })
      if (!porMail.empresaId || porMail.empresaId === empresaId) return { id: porMail.id, creado: false }
    }
  }
  if (!datos.firstName.trim()) return null
  const mismoNombre = await db.directorioContacto.findFirst({
    where: {
      organizationId: orgId, empresaId,
      firstName: { equals: datos.firstName.trim(), mode: 'insensitive' },
      lastName: { equals: datos.lastName.trim(), mode: 'insensitive' },
    },
    select: { id: true, email: true },
  })
  if (mismoNombre) {
    if (email && !mismoNombre.email) await db.directorioContacto.update({ where: { id: mismoNombre.id }, data: { email } })
    return { id: mismoNombre.id, creado: false }
  }
  const nuevo = await db.directorioContacto.create({
    data: {
      organizationId: orgId, empresaId,
      firstName: datos.firstName.trim(), lastName: datos.lastName.trim(),
      email, phone: datos.phone?.trim() || null,
    },
    select: { id: true },
  })
  return { id: nuevo.id, creado: true }
}

async function empresaParaParticular(db: any, orgId: string, ownerId: string, nombre: string) {
  const existente = await buscarEmpresaPorNombre(db, orgId, nombre)
  if (existente) return { ...existente, creada: false }
  const creada = await db.empresa.create({
    data: { organizationId: orgId, name: nombre, ownerId, tipoCliente: 'CONSUMIDOR_FINAL' },
    select: { id: true, name: true },
  })
  return { ...creada, creada: true }
}

/**
 * Resuelve (y si hace falta crea) la Empresa + contacto de una cotización.
 * Pensado para correr dentro de una transacción ($transaction) junto con el
 * alta de la cotización y su oportunidad.
 *
 * Orden de prioridad:
 *  1. nuevoCliente  → alta desde el cotizador (reusa si ya existe)
 *  2. contactoId    → su empresa; si es particular, empresa de consumidor final
 *  3. empresaId     → esa empresa; el destinatario tipeado queda como contacto
 *  4. nada          → error: no se guardan cotizaciones huérfanas
 */
export async function resolverDestinatarioCotizacion(
  db: any,
  ctx: { orgId: string; ownerId: string; org: { name?: string | null; crmName?: string | null } },
  input: DestinatarioInput,
): Promise<DestinatarioOk | DestinatarioError> {
  const { orgId, ownerId } = ctx
  let empresa: { id: string; name: string } | null = null
  let empresaCreada = false
  let contactoId: string | null = null
  let contactoCreado = false

  if (input.nuevoCliente) {
    const nc = input.nuevoCliente
    const firstName = (nc.firstName ?? '').trim()
    const lastName = (nc.lastName ?? '').trim()
    if (!firstName) return { ok: false, error: 'Falta el nombre del cliente', status: 400 }

    if (nc.tipo === 'EMPRESA') {
      const nombreEmpresa = (nc.empresaNombre ?? '').trim().slice(0, 200)
      if (!nombreEmpresa) return { ok: false, error: 'Falta el nombre de la empresa', status: 400 }
      if (NOMBRE_GENERICO.test(nombreEmpresa)) return { ok: false, error: 'Usá el nombre real de la empresa', status: 400 }
      if (esEmpresaPropia(nombreEmpresa, ctx.org)) {
        return { ok: false, error: 'No se puede cotizar a nombre de la propia empresa — cargá el cliente real', status: 400 }
      }
      const existente = await buscarEmpresaPorNombre(db, orgId, nombreEmpresa)
      if (existente) empresa = existente
      else {
        empresa = await db.empresa.create({
          data: { organizationId: orgId, name: nombreEmpresa, ownerId, tipoCliente: 'EMPRESA' },
          select: { id: true, name: true },
        })
        empresaCreada = true
      }
    } else {
      const nombre = `${firstName} ${lastName}`.trim()
      if (NOMBRE_GENERICO.test(nombre)) return { ok: false, error: 'Usá el nombre y apellido reales del cliente', status: 400 }
      // Si el mail ya es de un contacto con empresa, es esa persona: se usa
      // su empresa en vez de crear un consumidor final duplicado.
      const email = nc.email?.trim().toLowerCase()
      const yaCargado = email ? await buscarContactoPorEmail(db, orgId, email) : null
      if (yaCargado?.empresaId) {
        empresa = await db.empresa.findFirst({ where: { id: yaCargado.empresaId, organizationId: orgId }, select: { id: true, name: true } })
      }
      if (!empresa) {
        const r = await empresaParaParticular(db, orgId, ownerId, nombre)
        empresa = { id: r.id, name: r.name }
        empresaCreada = r.creada
      }
    }

    const c = await asegurarContactoEnEmpresa(db, orgId, empresa!.id, { firstName, lastName, email: nc.email, phone: nc.phone })
    contactoId = c?.id ?? null
    contactoCreado = !!c?.creado
  } else if (input.contactoId) {
    const contacto = await db.directorioContacto.findFirst({
      where: { id: input.contactoId, organizationId: orgId },
      select: { id: true, firstName: true, lastName: true, empresaId: true },
    })
    if (!contacto) return { ok: false, error: 'Contacto no encontrado', status: 400 }
    contactoId = contacto.id
    const empresaIdElegida = input.empresaId || contacto.empresaId
    if (empresaIdElegida) {
      empresa = await db.empresa.findFirst({ where: { id: empresaIdElegida, organizationId: orgId }, select: { id: true, name: true } })
      if (!empresa) return { ok: false, error: 'Empresa no encontrada', status: 400 }
      if (!contacto.empresaId) await db.directorioContacto.update({ where: { id: contacto.id }, data: { empresaId: empresa.id } })
    } else {
      // Particular sin empresa (el lead típico de WhatsApp) → consumidor final.
      const nombre = `${contacto.firstName ?? ''} ${contacto.lastName ?? ''}`.trim()
      if (!nombre || NOMBRE_GENERICO.test(nombre)) {
        return { ok: false, error: 'El contacto no tiene un nombre real — completalo antes de cotizar', status: 400 }
      }
      const r = await empresaParaParticular(db, orgId, ownerId, nombre)
      empresa = { id: r.id, name: r.name }
      empresaCreada = r.creada
      await db.directorioContacto.update({ where: { id: contacto.id }, data: { empresaId: empresa.id } })
    }
  } else if (input.empresaId) {
    empresa = await db.empresa.findFirst({ where: { id: input.empresaId, organizationId: orgId }, select: { id: true, name: true } })
    if (!empresa) return { ok: false, error: 'Empresa no encontrada', status: 400 }
    const nombre = input.recipientName?.trim() ?? ''
    const email = input.recipientEmail?.trim() ?? ''
    if (nombre || email) {
      const { firstName, lastName } = partirNombre(nombre)
      const c = await asegurarContactoEnEmpresa(db, orgId, empresa.id, { firstName, lastName, email })
      contactoId = c?.id ?? null
      contactoCreado = !!c?.creado
    }
  } else {
    return { ok: false, error: 'Elegí la empresa o el contacto (o cargá el cliente nuevo) antes de guardar la cotización', status: 400 }
  }

  if (!empresa) return { ok: false, error: 'No se pudo determinar el cliente de la cotización', status: 400 }
  if (esEmpresaPropia(empresa.name, ctx.org)) {
    return { ok: false, error: `No se puede cotizar a nombre de ${empresa.name} — elegí o cargá el cliente real`, status: 400 }
  }

  return { ok: true, empresaId: empresa.id, empresaNombre: empresa.name, contactoId, empresaCreada, contactoCreado }
}
