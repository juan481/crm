import { normalizarNombreEmpresa, esEmpresaPropia } from '@/lib/cotizacion-destinatario'

export interface GremioClienteInput {
  nombre: string
  contacto?: string | null
  telefono?: string | null
  email?: string | null
  cuit?: string | null
  localidad?: string | null
  notas?: string | null
}

const NOMBRE_GENERICO = /^(sin nombre|cliente( sin nombre| nuevo)?|consumidor final( \d+)?|particular|desconocido|n\/?a|varios|prueba|test)$/i

function clean(s: unknown): string | null {
  if (typeof s !== 'string') return null
  const t = s.trim()
  return t.length > 0 ? t : null
}

/**
 * Valida y crea (o reusa si el mismo técnico ya tiene un cliente con el mismo
 * nombre normalizado) un `GremioCliente` scopeado siempre a `(orgId, userId)`.
 *
 * Rechaza nombres comodín ("Consumidor final", "Cliente", etc.) y el nombre
 * de la propia organización (ej. "ABBA SEGURIDAD") para que el técnico cargue
 * el cliente real con el que está trabajando.
 */
export async function resolveOrCreateGremioCliente(
  db: any,
  orgId: string,
  userId: string,
  opts: { gremioClienteId?: string | null; nuevoCliente?: GremioClienteInput | null },
): Promise<{ ok: true; cliente: any } | { ok: false; error: string; status: number }> {
  if (opts.gremioClienteId) {
    const existing = await db.gremioCliente.findFirst({
      where: { id: opts.gremioClienteId, organizationId: orgId, userId },
    })
    if (!existing) {
      return { ok: false, error: 'Cliente no encontrado', status: 404 }
    }
    return { ok: true, cliente: existing }
  }

  const input = opts.nuevoCliente
  const nombre = clean(input?.nombre)
  if (!nombre) {
    return { ok: false, error: 'Cargá o elegí el cliente para poder cotizar', status: 400 }
  }
  if (nombre.length < 2 || NOMBRE_GENERICO.test(nombre)) {
    return { ok: false, error: 'Ingresá el nombre real de la empresa o cliente (no nombres genéricos)', status: 400 }
  }

  const org = await db.organization.findUnique({
    where: { id: orgId },
    select: { name: true, crmName: true },
  })
  if (org && esEmpresaPropia(nombre, org)) {
    return { ok: false, error: 'No podés cargar a la propia empresa como cliente final', status: 400 }
  }

  const norm = normalizarNombreEmpresa(nombre)
  if (norm) {
    const ownClients = await db.gremioCliente.findMany({
      where: { organizationId: orgId, userId },
      take: 300,
    })
    const duplicate = ownClients.find((c: any) => normalizarNombreEmpresa(c.nombre) === norm)
    if (duplicate) {
      // Completa campos vacíos si el técnico agregó teléfono/localidad/email ahora.
      const patch: Record<string, string> = {}
      const contacto = clean(input?.contacto)
      const telefono = clean(input?.telefono)
      const email = clean(input?.email)?.toLowerCase() ?? null
      const cuit = clean(input?.cuit)
      const localidad = clean(input?.localidad)
      const notas = clean(input?.notas)
      if (!duplicate.contacto && contacto) patch.contacto = contacto
      if (!duplicate.telefono && telefono) patch.telefono = telefono
      if (!duplicate.email && email) patch.email = email
      if (!duplicate.cuit && cuit) patch.cuit = cuit
      if (!duplicate.localidad && localidad) patch.localidad = localidad
      if (!duplicate.notas && notas) patch.notas = notas

      const updated = Object.keys(patch).length > 0
        ? await db.gremioCliente.update({ where: { id: duplicate.id }, data: patch })
        : duplicate
      return { ok: true, cliente: updated }
    }
  }

  const created = await db.gremioCliente.create({
    data: {
      organizationId: orgId,
      userId,
      nombre,
      contacto: clean(input?.contacto),
      telefono: clean(input?.telefono),
      email: clean(input?.email)?.toLowerCase() ?? null,
      cuit: clean(input?.cuit),
      localidad: clean(input?.localidad),
      notas: clean(input?.notas),
    },
  })
  return { ok: true, cliente: created }
}
