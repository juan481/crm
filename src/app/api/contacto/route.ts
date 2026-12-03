import { NextRequest, NextResponse } from 'next/server'
import { sendEmail, resolveOrgSmtpConfig } from '@/lib/email'
import { prisma } from '@/lib/db'

/** Escapa lo que escribe el visitante antes de meterlo en el HTML del mail. */
function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const MAX_LENGTH = { name: 120, company: 160, email: 200, phone: 40, message: 3000 }

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Revisá los datos del formulario.' }, { status: 400 })
    }
    const { name, company, email, phone, message, website } = body

    // Campo trampa (invisible en la landing): si viene completo es un bot. Se
    // responde OK para que no reintente, pero no se manda ni se guarda nada.
    if (website) {
      return NextResponse.json({ success: true, message: '¡Gracias! Tu solicitud ha sido recibida correctamente.' })
    }

    const tooLong = (Object.keys(MAX_LENGTH) as (keyof typeof MAX_LENGTH)[]).some(
      (key) => body[key] != null && (typeof body[key] !== 'string' || body[key].length > MAX_LENGTH[key])
    )
    if (tooLong || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim()))) {
      return NextResponse.json({ error: 'Revisá los datos del formulario.' }, { status: 400 })
    }

    if (!name || !email || !phone) {
      return NextResponse.json(
        { error: 'Por favor completá nombre, email y teléfono.' },
        { status: 400 }
      )
    }

    const cleanPhone = String(phone).trim()
    const safe = {
      name: escapeHtml(name),
      company: escapeHtml(company),
      email: escapeHtml(email),
      phone: escapeHtml(cleanPhone),
      message: escapeHtml(message),
    }
    const fechaHora = new Date().toLocaleString('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      dateStyle: 'full',
      timeStyle: 'medium',
    })

    const htmlContent = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <style>
          body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #0b0f19; color: #1e293b; margin: 0; padding: 24px; }
          .card { max-width: 620px; margin: 0 auto; background: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.15); }
          .header { background: linear-gradient(135deg, #ef4444 0%, #4f46e5 50%, #06b6d4 100%); padding: 28px 24px; color: white; text-align: center; }
          .content { padding: 28px 24px; }
          table { width: 100%; border-collapse: collapse; margin-top: 18px; font-size: 14px; }
          th, td { padding: 12px 14px; text-align: left; border-bottom: 1px solid #f1f5f9; }
          th { width: 35%; color: #64748b; font-weight: 600; font-size: 13px; text-transform: uppercase; letter-spacing: 0.5px; }
          td { color: #0f172a; font-weight: 500; }
          .badge { display: inline-block; padding: 4px 12px; border-radius: 9999px; background-color: #ede9fe; color: #6d28d9; font-weight: 700; font-size: 12px; }
          .btn-wa { display: inline-block; margin-top: 24px; padding: 14px 28px; border-radius: 12px; background-color: #25D366; color: white; text-decoration: none; font-weight: 800; font-size: 14px; text-align: center; box-shadow: 0 4px 14px 0 rgba(37, 211, 102, 0.4); }
          .footer { padding: 16px 24px; text-align: center; font-size: 12px; color: #94a3b8; background-color: #f8fafc; border-top: 1px solid #f1f5f9; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="header">
            <h1 style="margin:0; font-size: 22px; font-weight: 900; letter-spacing: -0.5px;">🚀 Nueva Solicitud de Demo JustCRM</h1>
            <p style="margin: 6px 0 0; font-size: 13px; opacity: 0.95;">Landing Page Oficial · CRM para Empresas de Seguridad & Servicios</p>
          </div>
          <div class="content">
            <span class="badge">Lead Calificado Web</span>
            <p style="margin-top: 14px; font-size: 15px; color: #334155; line-height: 1.5;">
              Se ha recibido una nueva solicitud de demostración guiada desde el formulario de contacto de la landing page:
            </p>
            <table>
              <tr>
                <th>Nombre:</th>
                <td><strong style="color: #0f172a; font-size: 15px;">${safe.name}</strong></td>
              </tr>
              <tr>
                <th>Empresa:</th>
                <td>${safe.company || 'No especificada'}</td>
              </tr>
              <tr>
                <th>Email:</th>
                <td><a href="mailto:${encodeURIComponent(String(email).trim())}" style="color: #4f46e5; text-decoration: none; font-weight: 600;">${safe.email}</a></td>
              </tr>
              <tr>
                <th>WhatsApp / Tel:</th>
                <td><a href="https://wa.me/${cleanPhone.replace(/[^0-9]/g, '')}" style="color: #059669; font-weight: bold; text-decoration: none;">${safe.phone}</a></td>
              </tr>
              ${message ? `<tr><th>Consulta / Notas:</th><td style="color: #334155; font-style: italic;">${safe.message}</td></tr>` : ''}
              <tr>
                <th>Fecha y Hora:</th>
                <td>${fechaHora}</td>
              </tr>
            </table>

            <div style="text-align: center; margin-top: 24px;">
              <a href="https://wa.me/${cleanPhone.replace(/[^0-9]/g, '')}?text=Hola%20${encodeURIComponent(name)},%20te%20contacto%20de%20JustCRM%20(JustCreate)%20por%20tu%20solicitud%20de%20demo." class="btn-wa" target="_blank">
                Abrir Chat de WhatsApp con el Prospecto →
              </a>
            </div>
          </div>
          <div class="footer">
            Notificación automática dirigida a contacto@justcreate.com.ar · JustCRM by JustCreate
          </div>
        </div>
      </body>
      </html>
    `

    // Si no sale el mail NI se guarda el prospecto, el lead se perdería en
    // silencio: en ese caso se avisa al visitante (que escriba por WhatsApp).
    let emailSent = false
    let leadSaved = false

    // La organización de Just Create dentro del CRM (LANDING_LEADS_ORG_ID): de
    // ella salen el mail (su SMTP/SES, como el resto del CRM; no hay uno global)
    // y en ella se guarda el prospecto. La base es compartida entre clientes:
    // NUNCA "la primera que aparezca".
    const leadsOrgId = process.env.LANDING_LEADS_ORG_ID?.trim()
    if (!leadsOrgId) console.warn('[Contacto API] LANDING_LEADS_ORG_ID sin configurar: no hay de dónde mandar el mail ni dónde guardar el lead.')
    const leadsOrg = leadsOrgId
      ? await prisma.organization
          .findUnique({
            where: { id: leadsOrgId },
            select: {
              id: true,
              smtpHost: true, smtpPort: true, smtpUser: true, smtpPass: true, smtpFrom: true,
              smtpProvider: true, sesRegion: true, sesAccessKeyId: true, sesSecretKey: true, sesFrom: true, sesConfigSet: true,
            },
          })
          .catch((err) => {
            console.error('[Contacto API] No se pudo leer la organización de leads:', err)
            return null
          })
      : null

    // 1. Envío de correo a contacto@justcreate.com.ar
    try {
      await sendEmail({
        to: 'contacto@justcreate.com.ar',
        subject: `🚀 Solicitud de Demo JustCRM: ${String(name).replace(/[\r\n]+/g, ' ')} (${String(company || 'Web Lead').replace(/[\r\n]+/g, ' ')})`,
        html: htmlContent,
        smtpConfig: resolveOrgSmtpConfig(leadsOrg),
      })
      emailSent = true
      console.log(`[Contacto API] Email de contacto enviado exitosamente para ${email}`)
    } catch (emailErr) {
      console.error('[Contacto API] Error al enviar email:', emailErr)
    }

    // 2. Registro como prospecto en el CRM de Just Create.
    try {
      if (leadsOrg) {
        await prisma.client.create({
          data: {
            name,
            company: company || null,
            email,
            phone: cleanPhone,
            status: 'PROSPECT',
            tags: JSON.stringify(['Landing Page', 'Solicitud Demo', 'Web']),
            organizationId: leadsOrg.id,
          },
        })
        leadSaved = true
        console.log(`[Contacto API] Prospecto registrado en base de datos: ${name}`)
      }
    } catch (dbErr) {
      console.warn('[Contacto API] No se pudo guardar lead en base de datos (ignorable):', dbErr)
    }

    if (!emailSent && !leadSaved) {
      return NextResponse.json(
        { error: 'No pudimos registrar tu solicitud. Escribinos por WhatsApp y te respondemos enseguida.' },
        { status: 502 }
      )
    }

    return NextResponse.json({
      success: true,
      message: '¡Gracias! Tu solicitud ha sido recibida correctamente. Nos pondremos en contacto a la brevedad.',
    })
  } catch (error) {
    console.error('[Contacto API] Error general:', error)
    return NextResponse.json(
      { error: 'Ocurrió un error inesperado al procesar la solicitud.' },
      { status: 500 }
    )
  }
}
