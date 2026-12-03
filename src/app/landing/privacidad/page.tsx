import type { Metadata } from 'next'
import Link from 'next/link'
import styles from './privacidad.module.css'

export const metadata: Metadata = {
  title: { absolute: 'Política de privacidad · JustCRM' },
  description: 'Qué datos guarda JustCRM cuando pedís una demo, para qué los usa, con quién los comparte y cómo pedir que se borren.',
  alternates: { canonical: 'https://crm.justcreate.com.ar/landing/privacidad' },
}

const UPDATED = '2 de diciembre de 2026'

type Section = { title: string; body: (string | string[])[] }

const SECTIONS: Section[] = [
  {
    title: 'Quiénes somos',
    body: [
      'JustCRM es un sistema de gestión comercial desarrollado y operado por Just Create, desde Argentina (contacto@justcreate.com.ar).',
      'Esta política aplica a este sitio público (crm.justcreate.com.ar/landing) y a los datos que nos dejás al pedir una demo. Los datos que cada empresa carga dentro de su propio CRM se rigen por el acuerdo con esa empresa, no por esta página.',
    ],
  },
  {
    title: 'Qué datos guardamos',
    body: [
      'Cuando completás el formulario "Solicitar una demo":',
      [
        'Nombre y apellido, empresa, email y WhatsApp o teléfono.',
        'Lo que nos escribas sobre tu equipo y lo que te gustaría mejorar.',
        'La fecha y hora de la solicitud.',
      ],
      'Datos técnicos de navegación: usamos Google Analytics para saber cuántas personas visitan esta página, de dónde llegan (por ejemplo, desde qué anuncio o link) y qué botones tocan (pedir una demo, WhatsApp, ingresar). Google Analytics usa cookies y registra datos como el tipo de dispositivo, el navegador y la ciudad aproximada. No le mandamos tu nombre, email ni teléfono.',
      'Google Analytics funciona solo en esta página pública. No está en el sistema (el login, el panel ni ninguna pantalla con datos de clientes).',
    ],
  },
  {
    title: 'Para qué los usamos',
    body: [
      [
        'Contactarte para coordinar y preparar la demo que pediste, y responder tus consultas.',
        'Registrar tu solicitud como contacto comercial en el CRM de Just Create, para hacerle seguimiento.',
        'Medir qué publicidad y qué partes de esta página funcionan, con datos agregados.',
      ],
      'No vendemos tus datos ni los usamos para mandarte publicidad de terceros.',
    ],
  },
  {
    title: 'Con quién se comparten',
    body: [
      'Solo con los proveedores que necesitamos para que esto funcione, cada uno para su parte:',
      [
        'Vercel: el servidor donde corre este sitio.',
        'Supabase: la base de datos donde se guarda tu solicitud.',
        'Nuestro proveedor de correo (por ejemplo, Amazon Web Services): para que el aviso de tu solicitud nos llegue por mail.',
        'Google Analytics (Google LLC): estadísticas de visitas de esta página.',
        'WhatsApp: si tocás un botón de WhatsApp, se abre tu propia app con un mensaje escrito; la conversación sigue por WhatsApp.',
      ],
      'Algunos de estos proveedores guardan datos fuera de la Argentina (por ejemplo, en Estados Unidos), con medidas de seguridad acordes. Al enviar el formulario aceptás esa transferencia internacional para poder responderte.',
      'Fuera de eso, solo compartimos datos si lo exige una ley o una orden judicial.',
    ],
  },
  {
    title: 'Cuánto tiempo los guardamos',
    body: [
      'Mientras haya una relación comercial en curso o puedas estar interesado en JustCRM. Si nos pedís que los borremos, los borramos.',
      'Las estadísticas de Google Analytics se conservan hasta 14 meses.',
    ],
  },
  {
    title: 'Seguridad',
    body: [
      'Las conexiones van cifradas (HTTPS) y el acceso a las solicitudes está limitado al equipo de Just Create. Ningún sistema es infalible: si detectamos un problema que afecte tus datos, te avisamos.',
    ],
  },
  {
    title: 'Tus derechos',
    body: [
      'Podés pedir acceso, corrección, actualización o eliminación de tus datos escribiendo a contacto@justcreate.com.ar. Te respondemos dentro de los plazos de la Ley 25.326 de Protección de los Datos Personales (10 días corridos para el acceso y 5 días hábiles para corregir o borrar).',
      'Para no ser medido por Google Analytics podés bloquear las cookies en tu navegador o usar el complemento de inhabilitación de Google Analytics (tools.google.com/dlpage/gaoptout).',
      'El titular de los datos personales tiene la facultad de ejercer el derecho de acceso a los mismos en forma gratuita a intervalos no inferiores a seis meses, salvo que se acredite un interés legítimo al efecto conforme lo establecido en el artículo 14, inciso 3 de la Ley N° 25.326.',
      'La Agencia de Acceso a la Información Pública, en su carácter de Órgano de Control de la Ley N° 25.326, tiene la atribución de atender las denuncias y reclamos que interpongan quienes resulten afectados en sus derechos por incumplimiento de las normas vigentes en materia de protección de datos personales.',
    ],
  },
  {
    title: 'Cambios',
    body: ['Si cambiamos esta política, actualizamos la fecha de arriba.'],
  },
]

export default function PrivacidadPage() {
  return (
    <main className={styles.page}>
      <div className={styles.wrap}>
        <Link href="/landing" className={styles.back}>← Volver a JustCRM</Link>
        <h1 className={styles.title}>Política de privacidad</h1>
        <p className={styles.intro}>
          Qué datos guarda JustCRM cuando pedís una demo, para qué los usa, con quién los comparte y cómo podés pedir que se corrijan o se borren.
        </p>
        <p className={styles.updated}>Última actualización: {UPDATED}</p>
        {SECTIONS.map((section) => (
          <section key={section.title} className={styles.section}>
            <h2>{section.title}</h2>
            {section.body.map((block, index) =>
              Array.isArray(block) ? (
                <ul key={index}>
                  {block.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ) : (
                <p key={index}>{block}</p>
              )
            )}
          </section>
        ))}
      </div>
    </main>
  )
}
