import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser, canAccess } from '@/lib/auth'
import { puedeVerServicios } from '@/lib/finance-access'
import { prisma } from '@/lib/db'
import { sanitizeMoneda, clampDiaVencimiento, normalizarAbonado, normalizarDealer, normalizarModulos, normalizarTramos } from '@/lib/servicios-recurrentes'

export const dynamic = 'force-dynamic'

interface Params { params: { id: string } }

const CICLOS = ['MENSUAL', 'TRIMESTRAL', 'SEMESTRAL', 'ANUAL', 'UNICO']
const ESTADOS = ['ACTIVO', 'PAUSADO', 'BAJA']
const MODOS = ['SAAS', 'PERPETUA', 'NINGUNA']

function str(v: unknown): string { return typeof v === 'string' ? v.trim() : '' }
function parseFecha(v: unknown): Date | null {
  const s = str(v)
  if (!s) return null
  const d = new Date(s)
  return isNaN(d.getTime()) ? null : d
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (!(await puedeVerServicios(payload.orgId, payload.role))) return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })

    const current = await prisma.servicioRecurrente.findFirst({
      where: { id: params.id, organizationId: payload.orgId },
      select: { id: true, contratoInicio: true, contratoFin: true },
    })
    if (!current) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })

    const b = await req.json().catch(() => ({}))
    const data: any = {}

    if ('nombre' in b) {
      const n = str(b.nombre)
      if (!n) return NextResponse.json({ error: 'El nombre no puede quedar vacío' }, { status: 400 })
      data.nombre = n
    }
    if ('modoLicencia' in b) data.modoLicencia = MODOS.includes(b.modoLicencia) ? b.modoLicencia : 'NINGUNA'
    if ('incluyeMonitoreo' in b) data.incluyeMonitoreo = b.incluyeMonitoreo === true
    if ('monto' in b) {
      const m = Number(b.monto)
      // Mismo criterio que el POST — ver comentario ahí.
      if (!Number.isFinite(m) || m <= 0) return NextResponse.json({ error: 'El monto tiene que ser mayor a 0' }, { status: 400 })
      data.monto = m
    }
    if ('moneda' in b) data.moneda = sanitizeMoneda(b.moneda)
    if ('ciclo' in b) data.ciclo = CICLOS.includes(b.ciclo) ? b.ciclo : 'MENSUAL'
    if ('diaVencimiento' in b) data.diaVencimiento = clampDiaVencimiento(b.diaVencimiento)
    if ('estado' in b) data.estado = ESTADOS.includes(b.estado) ? b.estado : 'ACTIVO'
    if ('canalIngreso' in b) data.canalIngreso = str(b.canalIngreso) || 'CRM'
    if ('medioCobro' in b) data.medioCobro = ['MERCADOPAGO', 'WHOP', 'MANUAL'].includes(b.medioCobro) ? b.medioCobro : null
    if ('serial' in b) data.serial = str(b.serial) || null
    if ('version' in b) data.version = str(b.version) || null
    if ('puestos' in b) data.puestos = b.puestos === '' || b.puestos == null ? null : Math.max(0, Math.round(Number(b.puestos) || 0))
    if ('notas' in b) data.notas = str(b.notas) || null
    if ('numeroAbonado' in b) {
      const n = normalizarAbonado(b.numeroAbonado)
      if (n === '') return NextResponse.json({ error: 'El N° de abonado sólo puede tener letras, números o guiones (2 a 20 caracteres)' }, { status: 400 })
      data.numeroAbonado = n
    }
    if ('dealer' in b) {
      const d = normalizarDealer(b.dealer)
      if (d === '') return NextResponse.json({ error: 'El código de Dealer tiene que ser 3 letras y 3 números (ej. ABC123)' }, { status: 400 })
      data.dealer = d
    }
    if ('modulos' in b) data.modulos = normalizarModulos(b.modulos)
    // Promoción, primer cobro y aumentos programados (Abba, dic. 2026).
    if ('descripcion' in b) data.descripcion = str(b.descripcion).slice(0, 2000) || null
    if ('condiciones' in b) data.condiciones = str(b.condiciones).slice(0, 2000) || null
    if ('promoMeses' in b) {
      const n = b.promoMeses === '' || b.promoMeses == null ? null : Math.round(Number(b.promoMeses))
      if (n !== null && (!Number.isFinite(n) || n < 0 || n > 36)) return NextResponse.json({ error: 'Los meses de promoción van de 0 a 36' }, { status: 400 })
      data.promoMeses = n || null
    }
    if ('promoMonto' in b) {
      const m = b.promoMonto === '' || b.promoMonto == null ? null : Number(b.promoMonto)
      if (m !== null && (!Number.isFinite(m) || m < 0)) return NextResponse.json({ error: 'El monto de promoción no puede ser negativo' }, { status: 400 })
      data.promoMonto = m
    }
    if ('fechaPrimerCobro' in b) data.fechaPrimerCobro = parseFecha(b.fechaPrimerCobro)
    if ('tramos' in b) {
      const tramos = normalizarTramos(b.tramos) ?? []
      data.tramos = { deleteMany: {}, create: tramos }
    }
    if ('contratoInicio' in b) data.contratoInicio = parseFecha(b.contratoInicio)
    if ('contratoFin' in b) data.contratoFin = parseFecha(b.contratoFin)

    const inicio = 'contratoInicio' in data ? data.contratoInicio : current.contratoInicio
    const fin = 'contratoFin' in data ? data.contratoFin : current.contratoFin
    if (inicio && fin && new Date(fin) < new Date(inicio)) {
      return NextResponse.json({ error: 'El fin de contrato no puede ser anterior al inicio' }, { status: 400 })
    }

    await prisma.servicioRecurrente.update({ where: { id: params.id }, data })
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[SERVICIOS-RECURRENTES PATCH]', error)
    return NextResponse.json({ error: 'Error al guardar' }, { status: 500 })
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const payload = await getCurrentUser()
    if (!payload) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
    if (!(await puedeVerServicios(payload.orgId, payload.role))) return NextResponse.json({ error: 'Sin permisos' }, { status: 403 })

    // Sólo borra si es de la org. Las facturas ya emitidas quedan (el FK es
    // onDelete: SetNull) — borrar el abono no borra la plata ya facturada.
    const res = await prisma.servicioRecurrente.deleteMany({
      where: { id: params.id, organizationId: payload.orgId },
    })
    if (res.count === 0) return NextResponse.json({ error: 'No encontrado' }, { status: 404 })
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[SERVICIOS-RECURRENTES DELETE]', error)
    return NextResponse.json({ error: 'Error al borrar' }, { status: 500 })
  }
}
