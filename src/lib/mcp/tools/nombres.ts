import { prisma } from '@/lib/db'
import { ToolError } from '../dispatch'
import type { CtxOrg } from './base'

// Nombres para las vistas previas ("vas a asignarle la tarea a Juan en ACME").
// Sólo devuelven el NOMBRE de un id que el asistente ya tiene, y siempre
// filtrando por la organización de trabajo. El listado de empresas y el de
// usuarios ya están abiertos a cualquier rol interno en la app (GET
// /api/empresas y /api/usuarios), así que no se expone nada que la persona
// no pueda ver. La validación real (permisos, pertenencia) la hace la ruta
// al ejecutar.

export async function empresaNombre(ctx: CtxOrg, id: string | undefined | null): Promise<string | null> {
  if (!id) return null
  const e = await prisma.empresa.findFirst({ where: { id, organizationId: ctx.org.id }, select: { name: true } })
  if (!e) throw new ToolError(`No existe la empresa ${id} en ${ctx.org.name}. Usá buscar.`, 404)
  return e.name
}

export async function usuarioNombre(ctx: CtxOrg, id: string | undefined | null): Promise<string | null> {
  if (!id) return null
  const u = await prisma.user.findFirst({
    where: { id, organizationId: ctx.org.id, status: { not: 'DELETED' as any }, role: { notIn: ['GREMIO', 'SUPPORT_EXTERNAL', 'CLIENTE'] as any } },
    select: { name: true },
  })
  if (!u) throw new ToolError(`No existe el usuario ${id} en ${ctx.org.name}. Usá buscar con tipo usuario.`, 404)
  return u.name
}
