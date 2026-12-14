import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { isAuthorizedCronRequest } from '@/lib/cron-auth'
import { claimCronRun } from '@/lib/idempotency'
import { resolveNotification } from '@/lib/notifications'
import { sendEmail, buildEmailHtml, resolveOrgSmtpConfig, isOrgEmailConfigured } from '@/lib/email'
import { argentinaDayKey } from '@/lib/timezone'
import { dueDateDeDia } from '@/lib/actividad'
import { construirReporte, guardarReporte, textoReporte, type ReporteDiarioData } from '@/lib/reporte-diario'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const JOB_NAME = 'reporte-diario'

function sumarDias(dayKey: string, n: number): string {
  return new Date(dueDateDeDia(dayKey).getTime() + n * 86_400_000).toISOString().slice(0, 10)
}

/** Último día hábil (lun–vie) anterior a `hoyKey`. */
function ultimoDiaHabil(hoyKey: string): string {
  let k = sumarDias(hoyKey, -1)
  while ([0, 6].includes(dueDateDeDia(k).getUTCDay())) k = sumarDias(k, -1)
  return k
}

// Reporte diario de productividad — 09:00 (Argentina), lun–vie. Pedido de
// Abba (dic. 2026) para Oscar y Sebastián. Opt-in: sólo para organizaciones
// con la fila NotificationSetting type='reporte-diario' activa
// (/configuracion/notificaciones). Guarda una foto por día en ReporteDiario
// (también los días de fin de semana, para que el histórico no tenga huecos)
// y manda por mail el del último día hábil.
export async function GET(req: NextRequest) {
  if (!isAuthorizedCronRequest(req)) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }
  const dryRun = req.nextUrl.searchParams.get('dryRun') === '1'

  try {
    const db = prisma as any
    const hoy = argentinaDayKey()
    const diaReporte = ultimoDiaHabil(hoy)
    const dias: string[] = []
    for (let k = diaReporte; k < hoy; k = sumarDias(k, 1)) dias.push(k)

    const orgs = await db.organization.findMany({
      select: {
        id: true, name: true, crmName: true, primaryColor: true, secondaryColor: true,
        smtpHost: true, smtpPort: true, smtpUser: true, smtpPass: true, smtpFrom: true,
        smtpProvider: true, sesRegion: true, sesAccessKeyId: true, sesSecretKey: true, sesFrom: true, sesConfigSet: true,
      },
    })

    const resumen = { emailsSent: 0, orgsDisabled: 0, orgsSinDestinatarios: 0, orgsSinCorreo: 0, orgsYaEnviado: 0, snapshots: 0 }
    const wouldSend: { org: string; email: string; personas: number }[] = []
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://crm.justcreate.com.ar').replace(/\/$/, '')

    for (const org of orgs) {
      const notif = await resolveNotification(org.id, 'reporte-diario')
      if (!notif.configured || !notif.enabled) { resumen.orgsDisabled++; continue }
      if (notif.emails.length === 0) { resumen.orgsSinDestinatarios++; continue }
      if (!isOrgEmailConfigured(org)) { resumen.orgsSinCorreo++; continue }
      if (!dryRun && !(await claimCronRun(JOB_NAME, org.id, dueDateDeDia(hoy)))) { resumen.orgsYaEnviado++; continue }

      let reporte: ReporteDiarioData | null = null
      for (const dia of dias) {
        if (dryRun) {
          if (dia === diaReporte) reporte = await construirReporte(db, org.id, dia)
          continue
        }
        const row = await guardarReporte(db, org.id, dia)
        resumen.snapshots++
        if (dia === diaReporte) reporte = row.data as ReporteDiarioData
      }
      if (!reporte) continue

      const orgName = org.name || org.crmName || 'CRM'
      const fechaLabel = dueDateDeDia(diaReporte).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
      const html = buildEmailHtml(
        `Reporte diario — ${fechaLabel}`,
        textoReporte(reporte, `${appUrl}/reportes`),
        orgName,
        org.primaryColor || '#6366f1',
        org.secondaryColor || '#8b5cf6',
      )
      const t = reporte.personas.reduce((a, p) => ({
        cot: a.cot + p.ind.cotizacionesRealizadas, ven: a.ven + p.ind.ventasConcretadas,
      }), { cot: 0, ven: 0 })
      const subject = `Reporte diario ${fechaLabel} — ${t.cot} cotizaciones, ${t.ven} ventas, ${reporte.org.tareasVencidas} vencidas — ${orgName}`

      const enviados: string[] = []
      for (const email of notif.emails) {
        if (dryRun) { wouldSend.push({ org: orgName, email, personas: reporte.personas.length }); continue }
        try {
          await sendEmail({ to: email, subject, html, smtpConfig: resolveOrgSmtpConfig(org) })
          enviados.push(email)
          resumen.emailsSent++
        } catch (err) {
          console.error('[CRON REPORTE-DIARIO] Error enviando a', email, err)
        }
      }
      if (!dryRun && enviados.length) {
        await db.reporteDiario.update({
          where: { organizationId_fecha: { organizationId: org.id, fecha: dueDateDeDia(diaReporte) } },
          data: { enviadoA: enviados, enviadoAt: new Date() },
        })
      }
    }

    return NextResponse.json({ ok: true, dryRun, hoy, diaReporte, dias, ...resumen, ...(dryRun ? { wouldSend } : {}) })
  } catch (error) {
    console.error('[CRON REPORTE-DIARIO]', error)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
