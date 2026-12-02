'use client'

import { useEffect } from 'react'

/**
 * Google Analytics 4 SOLO de la landing pública (crm.justcreate.com.ar/landing).
 * Nunca en el login, el dashboard, el portal ni ninguna pantalla con datos de clientes.
 *
 * Propiedad "JustCreate" de GA, flujo "CRM - landing" (G-CRDFY96SZY). En ese flujo
 * la medición mejorada tiene APAGADO "cambios de página según el historial": si se
 * prende, al pasar de la landing al login sin recargar GA mediría el sistema.
 *
 * Eventos:
 *  - demo_cta_click   clic en un "Solicitar demo" / "Conversemos" (ubicacion = de qué parte)
 *  - contact_click    clic en WhatsApp (contact_method = whatsapp)   → evento clave
 *  - login_click      clic en "Ingresar"
 *  - crm_demo_request formulario de demo enviado OK                → evento clave
 */
const GA_ID = process.env.NEXT_PUBLIC_LANDING_GA_ID?.trim() || 'G-CRDFY96SZY'

type Gtag = (...args: unknown[]) => void

declare global {
  interface Window {
    dataLayer?: unknown[]
    gtag?: Gtag
  }
}

function isTrackedEnvironment() {
  return process.env.NODE_ENV === 'production' && window.location.hostname === 'crm.justcreate.com.ar'
}

function ensureGtag(): Gtag | null {
  if (typeof window === 'undefined' || !isTrackedEnvironment()) return null
  if (window.gtag) return window.gtag
  window.dataLayer = window.dataLayer || []
  const gtag: Gtag = function () {
    // gtag.js espera el objeto `arguments`, no un array.
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer!.push(arguments)
  }
  window.gtag = gtag
  const script = document.createElement('script')
  script.async = true
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_ID)}`
  document.head.appendChild(script)
  gtag('js', new Date())
  gtag('config', GA_ID) // manda la página vista de la landing
  return gtag
}

export function trackLandingEvent(name: string, params: Record<string, unknown> = {}) {
  ensureGtag()?.('event', name, params)
}

/** De qué parte de la landing es el link: data-track, el id de la sección, o header/footer. */
function locationOf(link: Element): string {
  const tagged = link.closest<HTMLElement>('[data-track]')?.dataset.track
  if (tagged) return tagged
  const section = link.closest('section[id]')
  if (section) return section.id
  if (link.closest('header')) return 'header'
  if (link.closest('footer')) return 'footer'
  return 'otra'
}

export function LandingAnalytics() {
  useEffect(() => {
    ensureGtag()

    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return
      const link = event.target.closest('a[href]')
      if (!(link instanceof HTMLAnchorElement)) return
      const href = link.getAttribute('href') || ''
      const ubicacion = locationOf(link)
      if (href === '#contacto') {
        trackLandingEvent('demo_cta_click', { ubicacion })
      } else if (href.includes('wa.me/') || href.includes('api.whatsapp.com/')) {
        trackLandingEvent('contact_click', { contact_method: 'whatsapp', ubicacion })
      } else if (href === '/login') {
        trackLandingEvent('login_click', { ubicacion })
      }
    }
    // Captura: se registra antes de que el link navegue.
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [])

  return null
}
