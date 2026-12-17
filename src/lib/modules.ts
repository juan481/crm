import type { Role } from '@/types'

export const ROLES: Role[] = ['SUPER_ADMIN', 'ADMIN', 'ADMINISTRATIVO', 'SELLER', 'HR', 'TECHNICIAN']

export interface ModuleDefinition {
  id: string
  label: string
  // Roles que ven el módulo si NO hay fila en ModulePermission para esa
  // organización — calcado 1:1 de los arrays `roles` que ya estaban
  // hardcodeados en sidebar.tsx, para que ninguna organización existente
  // (Abba, Just Create) pierda ni gane nada el día que se activó este
  // sistema (tabla vacía = comportamiento idéntico a antes).
  defaultRoles: Role[]
  // Piso real de canAccess() en la(s) API(s) de este módulo. El panel de
  // permisos nunca puede habilitar un rol por debajo de esto — lo hace
  // cumplir POST /api/module-permissions, no sólo la UI.
  minRole: Role
}

// ADMINISTRATIVO (Norma, Abba) — ve la mayoría de los módulos operativos y
// financieros pero NUNCA Cotizador/Cotizaciones/Catálogo·gestión (no cotiza)
// ni nada de Configuración/Usuarios/Permisos (eso sigue siendo sólo ADMIN+,
// ver canAccess() en auth.ts — el rango 2.5 no llega a 'ADMIN'). Se agrega
// como defaultRole en cada módulo de la lista del pedido; un Super Admin
// puede ajustarlo después desde Configuración → Permisos como cualquier
// otro rol.
export const MODULE_DEFINITIONS: ModuleDefinition[] = [
  { id: 'dashboard',      label: 'Dashboard',       defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'ADMINISTRATIVO', 'SELLER'],                          minRole: 'SELLER' },
  { id: 'mi-dia',         label: 'Mi Día',          defaultRoles: ['TECHNICIAN'],                                              minRole: 'TECHNICIAN' },
  // Reportes de productividad (Abba, dic. 2026) — histórico del reporte
  // diario. Cada uno ve sólo a quien tiene a cargo (src/lib/equipo.ts), así
  // que habilitarlo a un rol no expone la actividad de otros. Default:
  // dirección y gerentes (ADMIN); piso SELLER para un supervisor de ventas.
  { id: 'reportes',       label: 'Reportes',        defaultRoles: ['SUPER_ADMIN', 'ADMIN'],                                    minRole: 'SELLER' },
  // Piso bajado a TECHNICIAN para que un Super Admin pueda activarle
  // Clientes a un Técnico puntual desde Permisos (pedido de Abba, caso
  // Kevin) — el default sigue siendo Vendedor+, ningún Técnico lo ve hasta
  // que alguien lo prenda a mano. Mismo criterio que Stock/Cotizador.
  { id: 'clientes',       label: 'Clientes (en Empresas)',      defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'ADMINISTRATIVO', 'SELLER'],                          minRole: 'TECHNICIAN' },
  // Piso bajado a TECHNICIAN para que un Super Admin pueda activarle Pipeline
  // a un Técnico puntual desde Permisos — pedido de Abba (Seba, 2026-10-01):
  // deriva clientes directo a perfiles técnicos/IT para que vendan. El
  // default sigue siendo Vendedor+, ninguna org cambia hasta que un Super
  // Admin prenda el toggle. Las APIs de /api/deals/* y /api/documentos/upload
  // chequean canAccess('SELLER') || roleHasModule(orgId, role, 'pipeline') —
  // sin eso el toggle sería sólo cosmético, mismo criterio que Cotizador/Stock.
  { id: 'pipeline',       label: 'Pipeline',        defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'ADMINISTRATIVO', 'SELLER'],                          minRole: 'TECHNICIAN' },
  { id: 'tareas',         label: 'Tareas',          defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'ADMINISTRATIVO', 'SELLER', 'TECHNICIAN', 'HR'],      minRole: 'TECHNICIAN' },
  // Técnico puede ganar Cotizador / Cotizaciones / Catálogo desde el panel de
  // permisos (piso bajado a TECHNICIAN). El default sigue siendo SELLER+, así
  // que ninguna org existente cambia hasta que un Super Admin prenda el toggle.
  // Las APIs de estos módulos chequean roleHasModule() (ver src/lib/module-access.ts).
  { id: 'cotizador',      label: 'Cotizador',       defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'SELLER'],                          minRole: 'TECHNICIAN' },
  { id: 'cotizaciones',   label: 'Cotizaciones',    defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'SELLER'],                          minRole: 'TECHNICIAN' },
  { id: 'catalogo',       label: 'Catálogo',        defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'ADMINISTRATIVO', 'SELLER'],        minRole: 'TECHNICIAN' },
  { id: 'portal-gremio',  label: 'Portal Gremio',   defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'ADMINISTRATIVO', 'SELLER'],        minRole: 'SELLER' },
  // "Catálogo · cargar productos y stock" — permiso separado de sólo ver el
  // catálogo. Habilita /catalogo/gestion + las APIs de alta/edición de
  // productos y ajuste de stock. Default ADMIN+.
  { id: 'catalogo-gestion', label: 'Catálogo · cargar productos y stock', defaultRoles: ['SUPER_ADMIN', 'ADMIN'],              minRole: 'TECHNICIAN' },
  { id: 'tickets',        label: 'Tickets',         defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'ADMINISTRATIVO', 'SELLER', 'TECHNICIAN'],            minRole: 'TECHNICIAN' },
  // Técnico gana Eventos por default a partir de este sistema — requiere el
  // piso ampliado en src/app/api/eventos/route.ts y [id]/route.ts (GET) para
  // que este default sea real y no sólo cosmético (ver comentario ahí).
  { id: 'eventos',        label: 'Eventos',         defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'SELLER', 'TECHNICIAN'],            minRole: 'TECHNICIAN' },
  { id: 'comunicaciones', label: 'Comunicaciones',  defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'ADMINISTRATIVO', 'SELLER'],                          minRole: 'SELLER' },
  // Piso bajado a TECHNICIAN para que RRHH y Técnicos puedan ganar la
  // bandeja de WhatsApp desde el panel de Permisos — mismo criterio que
  // Cotizador/Depósito más arriba. El default sigue siendo SELLER+, así que
  // ninguna org existente cambia hasta que un Super Admin prenda el toggle.
  // Las APIs de /api/conversaciones/* chequean roleHasModule() (ver
  // src/lib/module-access.ts) — sin eso, el toggle sería sólo cosmético.
  { id: 'conversaciones', label: 'WhatsApp',        defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'SELLER'],                          minRole: 'TECHNICIAN' },
  // Piso bajado de ADMIN a SELLER (ADMINISTRATIVO cae en el medio, rango 2.5)
  // para que Norma pueda tener Servicios/Licencias sin ser ADMIN — mismo
  // criterio que Stock/Cotizador más arriba. Las APIs de
  // /api/servicios-recurrentes/* chequean canAccess('ADMIN') || roleHasModule(...).
  { id: 'servicios',      label: 'Servicios',       defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'ADMINISTRATIVO'],                  minRole: 'SELLER' },
  // Idem — las APIs de /api/facturas/* y /api/invoices/* chequean
  // canAccess('ADMIN') || roleHasModule(...).
  { id: 'facturas',       label: 'Facturación',     defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'ADMINISTRATIVO'],                  minRole: 'SELLER' },
  // Depósito — stock físico propio, movimientos y alertas de costo. El piso
  // baja a TECHNICIAN para que un encargado de depósito (rol Técnico en Abba)
  // pueda tenerlo desde el panel de Permisos; el default sigue siendo ADMIN+.
  // Las APIs de /api/stock/* chequean canAccess('ADMIN') || roleHasModule(...).
  { id: 'stock',          label: 'Depósito · Stock', defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'ADMINISTRATIVO'],                 minRole: 'TECHNICIAN' },
  // Compras a proveedores + OCR de facturas + cuentas por pagar. Toca datos
  // de costo y pago → default y piso más altos que Stock. Piso bajado a
  // SELLER para admitir a ADMINISTRATIVO (rango 2.5) — las APIs de
  // /api/compras/* chequean canAccess('ADMIN') || roleHasModule(...).
  { id: 'compras',        label: 'Depósito · Compras', defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'ADMINISTRATIVO'],               minRole: 'SELLER' },
  // Gastos del día a día (nafta, librería, services) — pedido de Abba,
  // Seba 25/10. Mismo criterio que Compras: dato de plata, default ADMIN+
  // y Administrativo; las APIs de /api/gastos/* chequean puedeVerGastos().
  { id: 'gastos',         label: 'Gastos',          defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'ADMINISTRATIVO'],                  minRole: 'SELLER' },
  // Entregas / remitos internos — egresos de material a obra o mostrador.
  // Piso TECHNICIAN (el depósito prepara y entrega); default ADMIN+.
  { id: 'entregas',       label: 'Depósito · Entregas', defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'ADMINISTRATIVO'],              minRole: 'TECHNICIAN' },
  { id: 'documentos',     label: 'Documentos',      defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'ADMINISTRATIVO', 'SELLER'],        minRole: 'SELLER' },
  // Piso bajado a TECHNICIAN — mismo caso Kevin que Clientes/Pipeline: las
  // APIs de lectura (/api/empresas, /api/empresas/options) ya estaban
  // abiertas a cualquier rol autenticado (las necesita el picker de
  // Tickets/Mi Día), pero el directorio completo (/empresas) seguía sin
  // poder habilitarse acá por este piso — un Técnico no podía ni ver la
  // ficha completa de la empresa que estaba visitando. Comparte moduleId con
  // "Proveedores" en el sidebar, PERO ese ítem tiene su propio `roles` sin
  // TECHNICIAN/ADMINISTRATIVO/HR a propósito — prender este toggle NO le da
  // Proveedores a un Técnico, sólo Empresas (ver sidebar.tsx).
  { id: 'empresas',       label: 'Empresas',        defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'ADMINISTRATIVO', 'SELLER'],        minRole: 'TECHNICIAN' },
  // Piso bajado a TECHNICIAN — pedido de Abba (Seba, 2026-10-02): un Técnico
  // derivado por Pipeline no podía abrir el contacto del cliente que le
  // habían pasado ("de los chats que me derivaste, de ninguno tengo el
  // contacto"), porque este piso seguía en SELLER aunque Empresas/Clientes/
  // Pipeline ya se hubieran bajado antes. El default sigue siendo Vendedor+,
  // ninguna org cambia hasta que un Super Admin prenda el toggle.
  { id: 'contactos',      label: 'Contactos',       defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'ADMINISTRATIVO', 'SELLER'],        minRole: 'TECHNICIAN' },
  { id: 'rrhh',           label: 'RRHH',            defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'HR'],                              minRole: 'HR' },
  { id: 'mi-asistencia',  label: 'Mi Asistencia',   defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'SELLER', 'TECHNICIAN', 'HR'],      minRole: 'TECHNICIAN' },
  // Legajo de vigiladores (ABBA FISICA, reestructuración 2026-10) — dato
  // sensible de personal. minRole 'HR' bloquea de verdad a TECHNICIAN (rango
  // 0, por debajo de HR) pero NO a SELLER (rango 2, por ENCIMA de HR en
  // ROLE_LEVEL) — mismo límite estructural que ya tiene 'rrhh' con el mismo
  // piso: no hay un único minRole que incluya HR y excluya SELLER en una
  // jerarquía lineal. Default ADMINISTRATIVO+HR (quienes lo gestionan en la
  // práctica); que SELLER lo tenga requiere que un Super Admin lo prenda a
  // mano en Permisos — un fat-finger posible, no un agujero por default.
  // Piso bajado a TECHNICIAN (29/10, pedido de Abba/Seba): una persona que
  // SÓLO gestiona vigiladores. Los permisos son por rol, no por persona: como
  // Administrativo compartía todo con Norma y como RRHH todo con Sergio. Abba
  // no usa el rol Técnico (sus técnicos pasaron a Vendedor), que es el más
  // acotado de todos → Técnico con todo apagado menos Legajos. El default
  // sigue sin TECHNICIAN: nadie lo gana sin que un Super Admin lo prenda.
  // Todo Legajos (pantallas, /api/legajos, documentos del legajo) chequea
  // roleHasModule('legajos'), no canAccess(), así que este piso alcanza.
  { id: 'legajos',        label: 'Legajos',         defaultRoles: ['SUPER_ADMIN', 'ADMIN', 'ADMINISTRATIVO', 'HR'],           minRole: 'TECHNICIAN' },
]

export function getModule(id: string): ModuleDefinition | undefined {
  return MODULE_DEFINITIONS.find((m) => m.id === id)
}

// Prefijo de ruta de cada módulo — para que app-shell.tsx pueda dejar entrar
// a un TECHNICIAN/HR a las rutas de los módulos que un Super Admin le
// habilitó (por default TECHNICIAN sólo puede /mi-dia, /tareas, /tickets,
// /eventos…, HR sólo /rrhh, /mi-asistencia, /tareas, /ayuda, /mi-perfil — ver
// ROLE_ALLOWED_PREFIXES en app-shell.tsx). Se listan TODOS los módulos con
// minRole TECHNICIAN o HR, incluidos los que ya están en el baseline de esos
// roles — es defensa en profundidad: si el día de mañana cambia el baseline,
// el guard de rutas sigue sabiendo adónde puede entrar alguien con el
// permiso prendido, sin depender de que nadie se acuerde de tocar acá
// también (exactamente el bug que faltaba acá para "clientes" — minRole
// TECHNICIAN desde el caso Kevin, pero nunca se agregó esta entrada).
export const MODULE_ROUTES: Record<string, string> = {
  'mi-dia': '/mi-dia',
  // Clientes vive dentro de Empresas (dic. 2026): el módulo habilita /empresas.
  clientes: '/empresas',
  catalogo: '/catalogo',
  'catalogo-gestion': '/catalogo/gestion',
  cotizador: '/cotizador',
  cotizaciones: '/cotizaciones',
  'portal-gremio': '/portal-gremio',
  pipeline: '/pipeline',
  empresas: '/empresas',
  contactos: '/contactos',
  tareas: '/tareas',
  tickets: '/tickets',
  eventos: '/eventos',
  stock: '/stock',
  compras: '/compras',
  entregas: '/entregas',
  conversaciones: '/conversaciones',
  'mi-asistencia': '/mi-asistencia',
  legajos: '/legajos',
}

// Jerarquía idéntica a canAccess() en src/lib/auth.ts — duplicada acá a
// propósito para no crear una dependencia circular entre src/lib/auth.ts
// (server-only, usa next/headers) y este archivo (importado también por el
// sidebar, client component). Si canAccess() cambia de jerarquía, este mapa
// tiene que cambiar junto — ambos están cerca y comentados.
const ROLE_LEVEL: Record<Role, number> = {
  SUPER_ADMIN: 4,
  ADMIN: 3,
  ADMINISTRATIVO: 2.5,
  SELLER: 2,
  HR: 1,
  TECHNICIAN: 0,
  // GREMIO, CLIENTE y SUPPORT_EXTERNAL no entran a ROLES (no deben aparecer
  // como columna en la matriz de /configuracion/permisos, que gobierna el
  // sidebar del AppShell interno que esos portales nunca ven) — sólo están
  // acá para que TS no rompa. Mismo criterio que auth.ts.
  GREMIO: -1,
  CLIENTE: -1,
  SUPPORT_EXTERNAL: -1,
}

export function roleAtLeast(role: Role, required: Role): boolean {
  return ROLE_LEVEL[role] >= ROLE_LEVEL[required]
}
