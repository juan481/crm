# ABBA — documento de traspaso (para retomar el trabajo)

Pensado para que otra persona u otra IA agarre el trabajo de Abba sin
contexto previo. Dice qué hay, qué se hizo, qué falta, qué está bloqueado y
cómo probar cada cosa. El detalle histórico (diagnósticos, causas, API de
Mercado Pago, ARCA) está en [ABBA-MEJORAS-2026-12.md](ABBA-MEJORAS-2026-12.md).

Última actualización: 14/12/2026.

---

## 1. Contexto mínimo

| Qué | Valor |
|---|---|
| Producto | CRM multi-tenant de Just Create. Abba (seguridad privada / monitoreo) es un tenant más |
| Repo | github.com/juan481/crm, rama `main` |
| Stack | Next.js 14 (App Router) · Prisma 5 · Supabase Postgres · react-query · Tailwind · Vercel (crons en `vercel.json`) |
| Producción | crm.justcreate.com.ar (también crm-ebon-one.vercel.app) |
| Vercel | proyecto `prj_7bsZ4L5r8Ye9CDNvHIXo4W6PBaMU`, team `team_2CaI8Es6fifce6bC9VkUP5cm` |
| Org de Abba | `4e5924f4-850b-407e-9853-6e22d5eaf54c` |
| Pedido original | Minuta de reunión con Sebastián Pierini (Seba), 15 puntos |

Personas de Abba que aparecen en el trabajo:

| Persona | Usuario | Notas |
|---|---|---|
| Oscar Ale | `cmsyywz050007vql38xleadw9`, rol ADMIN | CEO. Recibe el reporte diario |
| Sebastián Pierini (Seba) | `cmpw1hwao0001ps7aay0xug1x` | Sector Comercial, supervisor comercial. Recibe el reporte diario |
| Emmanuel Sánchez, Dino Nogueira | — | Sector Comercial, "A cargo de" Seba |
| Cristina Fornero | rol Técnico, sólo Legajos | La minuta dice "Cristina Ferraro": sin confirmar que sea la misma |

### Reglas que no se negocian

1. **La base de Supabase es compartida entre tenants.** Cambios de schema
   sólo aditivos y nullable (ADD COLUMN, CREATE TABLE, índices, FK). Nunca
   renombrar, borrar ni cambiar tipo. Nunca `--accept-data-loss`.
2. Antes de cada deploy con cambios de schema: `npx prisma migrate diff
   --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma
   --script` y revisar que no haya DROP/ALTER COLUMN; después `npm run
   db:push` (o `npx prisma db push --skip-generate`).
3. **Toda tabla nueva necesita RLS** (`ALTER TABLE "X" ENABLE ROW LEVEL
   SECURITY;`, sin policies; el CRM entra con la service role). Ejemplo:
   `scripts/rls-abba-dic-2026.ts`.
4. No inventar campos ni procesos que Abba no haya respaldado (RRHH,
   VigiControl). No empezar hardware sin el modelo. No rediseñar la UI.
5. No modificar ni borrar datos de Abba sin OK explícito de Juan (en
   particular, no correr `scripts/abba-auditoria-cotizaciones.ts
   --limpiar-pipeline`).
6. Las 4 h de "jornada mínima en CRM" son **sólo referencia configurable y
   apagada**; nunca regla automática de incumplimiento.

### Deploy

Push a `main` → Vercel despliega solo. No hay staging. Flujo usado:

```bash
npx tsc --noEmit -p .        # next lint no está configurado; tsc es el chequeo
npx next build               # opcional pero recomendado (tarda ~3-5 min)
# si tocaste schema: migrate diff + db push (ver reglas)
git add <archivos puntuales>  # NO: tsconfig.tsbuildinfo, SUBIR-CRM.bat, bats-viejos/, output/, scripts/tmp-*.ts ajenos
git commit && git push origin main
```

Después verificar el deployment en Vercel (estado READY) y que las rutas
nuevas respondan (401 sin sesión es lo esperado en las API).

### Scripts de prueba contra la base real

Patrón usado: copiar el script a la raíz de `crm/` (para que `tsx` resuelva
los alias `@/`), correr `npx tsx script.ts`, borrarlo. Siempre de **sólo
lectura**, o dentro de una transacción que termina en rollback (lanzar un
error al final del `$transaction`). Los scripts sueltos en `scripts/`
necesitan `export {}` al final para que `tsc` no choque por `main` duplicado.

---

## 2. Mapa de lo que existe

### Permisos y navegación

- Roles: `SUPER_ADMIN`, `ADMIN`, `ADMINISTRATIVO`, `SELLER`, `HR`,
  `TECHNICIAN` (+ `GREMIO`, `CLIENTE`, `SUPPORT_EXTERNAL` para portales).
  Jerarquía con `canAccess` en `src/lib/auth*`.
- Módulos prendibles por rol y por org: `src/lib/modules.ts`
  (`MODULE_DEFINITIONS`, `roleHasModule`, `MODULE_ROUTES`). Configuración →
  Permisos los edita el Super Admin.
- Menú: `src/components/layout/sidebar.tsx` (cada ítem con `moduleId`;
  `alsoModuleIds` para ítems que abren con cualquiera de varios módulos).
- `src/components/layout/app-shell.tsx`: HR y TECHNICIAN sólo entran a sus
  rutas + las de los módulos que tengan prendidos (`MODULE_ROUTES`).
- **Jerarquía comercial** (punto 3), aparte de los roles: `User.area`
  (`src/lib/areas.ts`: COMERCIAL, ADMINISTRACION, RRHH, TECNICA,
  SEGURIDAD_FISICA) y `User.supervisorId`. `src/lib/equipo.ts →
  usuariosVisibles`: SUPER_ADMIN ve toda la org; el resto se ve a sí mismo +
  su árbol de supervisión. Se decidió **no** crear un rol nuevo porque
  rompería los rangos de `canAccess` en ~100 rutas.

### Fechas

`Task.dueDate` es la medianoche UTC del día (clave de día). Usar los
helpers de zona Argentina (`argentinaDayKey`, `argentinaDayStart`,
`argentinaTimeToInstant`, `argentinaDateKeyToDayStart`) y los de
`src/lib/actividad.ts` (`dueDateDeDia`, `rangoDiaAR`, `diasDeAtraso`). Para
horas en texto: `hourCycle: 'h23'` (si no, sale "a. m.").

### Crons

Patrón: `isAuthorizedCronRequest` (header `Authorization: Bearer
$CRON_SECRET`), `claimCronRun` (idempotencia por día y org),
`resolveNotification(orgId, tipo)` (opt-in + destinatarios desde
Configuración → Notificaciones), `sendEmail` + `buildEmailHtml` (texto
plano con `\n`), `resolveOrgSmtpConfig`/`isOrgEmailConfigured`. Casi todos
aceptan `?dryRun=1` (no escribe ni manda).

---

## 3. Qué se hizo (por punto de la minuta)

Commits: `f670e45` (14/12, los 15 puntos) y el commit de unificación
Empresas/Clientes (14/12, posterior).

| # | Pedido | Estado | Archivos principales |
|---|---|---|---|
| 1 | Empresas y Clientes unificados, semáforo, alertas | **Hecho** | ver 3.1 |
| 2 | Mi día | **Hecho** | `src/app/(dashboard)/mi-dia/page.tsx`, `src/components/mi-dia/centro-del-dia.tsx`, `src/app/api/mi-dia/resumen/route.ts`, `src/lib/actividad.ts` |
| 3 | Gerente comercial / supervisor | **Hecho** | `src/lib/areas.ts`, `src/lib/equipo.ts`, `src/app/api/settings/users/**`, `src/app/(dashboard)/configuracion/usuarios/page.tsx` |
| 4 | Vencidas persistentes | **Hecho** | `src/components/mi-dia/alerta-vencidas.tsx` (Dashboard), `src/app/api/tareas/[id]/route.ts` (historial `[Historial]` al reasignar y al resolver con atraso) |
| 5 | Reporte diario 09:00 + Reportes | **Hecho** | ver 3.2 |
| 6 | Suscripciones Mercado Pago | **Bloqueado** | ver sección 4 |
| 7 | Promos y aumentos programados | **Hecho** | `src/lib/servicios-recurrentes.ts` (`montoVigente`), `src/lib/billing-recurrente.ts`, `src/components/servicios/servicio-form.tsx`, `src/app/api/servicios-recurrentes/**` |
| 8 | ARCA | **Bloqueado** | ver sección 4 |
| 9 | Accesos al portal | **Hecho (parcial)** | `src/components/empresas/portal-acceso-card.tsx` (compartir por WhatsApp / copiar) |
| 10 | Cotizador y Pipeline (crítico) | **Hecho** | `src/lib/cotizacion-destinatario.ts`, `src/lib/cotizacion-pipeline.ts`, `src/app/api/cotizador/{send,cliente}/route.ts`, `src/app/api/cotizaciones/[id]/route.ts`, `src/app/api/deals/[id]/route.ts`, `src/app/(dashboard)/cotizador/page.tsx`, `scripts/abba-auditoria-cotizaciones.ts` |
| 11 | RRHH digital / VigiControl | **Bloqueado** | ver sección 4 |
| 12 | Derivaciones entre áreas | **Hecho** | `src/app/api/tickets/[id]/derivar/route.ts`, `src/components/tickets/ticket-derivaciones.tsx`, `Ticket.areaOrigen/areaDestino`, tabla `TicketDerivacion` |
| 13 | Accesibilidad | **Hecho** | `src/app/globals.css` (contraste, foco 3 px, mínimo 12 px, `prefers-reduced-motion`, `html.texto-grande`), `src/store/theme-store.ts`, toggle en Mi perfil |
| 14 | Asistente físico IA | **Bloqueado** | sin código; esperar modelo |
| 15 | CVs | **Investigado, sin cambios** | nada se perdió (101 CVs en carpeta "CVs"; "RRHH- CV" siempre vacía) |

### 3.1 Empresas = Clientes (un solo lugar)

Ya había un solo modelo (`Empresa` con `isCliente`, `esProveedor`); lo que
estaba duplicado eran las pantallas. Ahora:

- **Un solo ítem de menú: "Empresas y clientes"** (`/empresas`). Abre si el
  rol tiene prendido el módulo `empresas` **o** `clientes` (el módulo
  `clientes` ahora habilita `/empresas`, ver `MODULE_ROUTES`).
- Lista (`src/app/(dashboard)/empresas/page.tsx`): pestañas **Todas /
  Clientes / Prospectos / Proveedores** + filtros de estado comercial,
  "con alerta", búsqueda; "Sólo mi cartera" para vendedores. La
  exportación respeta los mismos filtros. Mapeo a la API (`GET
  /api/empresas`): Clientes → `isCliente=true`; Prospectos →
  `isCliente=false&esProveedor=false`; Proveedores → `esProveedor=true`;
  cartera → `scope=cartera`.
- Ficha (`src/app/(dashboard)/empresas/[id]/page.tsx`): estado comercial +
  alerta interna + contadores (`src/components/empresas/estado-comercial.tsx`),
  y debajo **Seguimiento** (`src/components/empresas/empresa-seguimiento.tsx`):
  Actividad reciente, Oportunidades, Tickets, Tareas (lo que antes estaba
  en la vista 360° de `/clientes/[id]`). Contactos, servicios, notas,
  cotizaciones, facturas y portal ya estaban en la ficha.
- Redirecciones (los links viejos siguen funcionando): `/clientes` y
  `/clients` → `/empresas?tipo=clientes`; `/clientes/[id]` y
  `/clients/[id]` → `/empresas/[id]`. El buscador del header y el Dashboard
  ya apuntan a `/empresas`.
- Estado comercial: `Empresa.estadoComercial` (LEAD / NEGOCIACION / ACTIVO /
  NO_APTO, nullable). Si está vacío se **deriva** (`src/lib/estado-comercial.ts
  → estadoComercialEfectivo`): cliente → ACTIVO; con oportunidad abierta →
  NEGOCIACION; si no → LEAD. NO_APTO sólo a mano. `Empresa.alertaInterna`
  es un texto que se muestra como banner en la ficha y en la lista.

### 3.2 Reporte diario y Reportes

- `src/lib/reporte-diario.ts`: `construirReporte(db, orgId, dia)` arma la
  foto de un día (por persona: indicadores de `actividad.ts`, asistencia,
  tickets; por org: facturas por moneda, tickets, legajos, vencidas).
  `guardarReporte` la persiste en `ReporteDiario` (único por org+fecha).
- Cron `GET /api/cron/reporte-diario`, lun–vie 12:00 UTC (09:00 AR). Guarda
  las fotos desde el último día hábil hasta ayer y manda el mail del último
  día hábil. Opt-in: notificación `reporte-diario` en Configuración →
  Notificaciones (Abba: prendida, destinatarios Oscar y Seba; primer envío
  15/12/2026 09:00).
- `/reportes` (`src/app/(dashboard)/reportes/page.tsx`, API
  `src/app/api/reportes/route.ts` + `src/lib/reportes-agregado.ts`): rango
  de hasta 31 días, filtro por persona y sector, comparación con el período
  anterior, métricas de derivaciones por sector (sólo viendo toda la org).
  Los días sin foto se generan al vuelo en tandas de 6 con un límite de
  40 s; si no alcanza, la respuesta trae `incompleto` y la UI ofrece
  recargar.
- Referencia de minutos en CRM: `Organization.reporteUmbralMinutos`
  (null = apagada), `PATCH /api/reportes/config` (sólo SUPER_ADMIN, 15–720).
- Módulo `reportes` (por defecto SUPER_ADMIN y ADMIN).

### Cambios de schema hechos (todos aditivos, ya aplicados en la base)

`User.area`, `User.supervisorId`; `Empresa.estadoComercial`,
`Empresa.alertaInterna`; `Ticket.areaOrigen`, `Ticket.areaDestino`;
`ServicioRecurrente.{descripcion, condiciones, promoMeses, promoMonto,
fechaPrimerCobro}` + relación `tramos`; `Organization.reporteUmbralMinutos`;
tablas nuevas `TicketDerivacion`, `ServicioTramoPrecio`, `ReporteDiario`
(con RLS). La unificación Empresas/Clientes **no** tocó schema.

### Datos cambiados en la base de Abba

- Seba: sector COMERCIAL. Emmanuel Sánchez y Dino Nogueira: sector
  COMERCIAL, a cargo de Seba.
- Notificación `reporte-diario` prendida con Oscar y Seba.
- Nada más (las cotizaciones huérfanas y las oportunidades fantasma **no**
  se tocaron).

---

## 4. Qué falta

### Bloqueado por Abba / terceros (no avanzar sin el insumo)

| Punto | Falta | Qué hay listo / cómo encararlo |
|---|---|---|
| 6 Mercado Pago | Cuenta y credenciales MP de Abba + OK para guardarlas | Ya hay preapproval + webhook + idempotencia, pero con un solo juego de credenciales (Just Create) y candado `PAYMENTS_ORG_IDS`. Falta credenciales por org (cifradas) y webhook ruteado por org. API de MP verificada en ABBA-MEJORAS-2026-12.md |
| 8 ARCA | Certificado digital, punto de venta para web services, contador | **No existe integración ARCA/AFIP** (numeración interna, sin CAE). Construir WSAA + WSFEv1 con idempotencia (unique ptoVta/tipo/número/CAE y `FECompConsultar` antes de reintentar) |
| 11 RRHH / VigiControl | Planillas reales (objetivos, horarios, vacaciones, recorridas) y acceso/export de VigiControl | Hay legajo de vigilador, cursos, turnos manuales, carnet. No inventar campos |
| 14 Asistente físico | Modelo del equipo | Se podría exponer un "resumen del día" reusando `/api/mi-dia/resumen` |
| 9 Portal (resto) | Saber si el "usuario del portal" es de este CRM o de la plataforma de monitoreo | El alta por número de abonado y compartir por WhatsApp ya funcionan |

### Decisiones pendientes (preguntar antes de tocar)

1. **4 oportunidades fantasma** (USD 3.175,94 de proyección falsa, su
   cotización ya no existe): `npx tsx scripts/abba-auditoria-cotizaciones.ts`
   las lista; `--limpiar-pipeline` las borra. **No corrido.**
2. **27 cotizaciones sin empresa + 29 a nombre de ABBA SEGURIDAD**: sólo
   Abba sabe el cliente real; se reasignan a mano con "Asignar cliente" en
   la cotización.
3. **Oscar en Reportes y Mi día**: es ADMIN, así que en /reportes sólo se ve
   a sí mismo (la visión de toda la org es de SUPER_ADMIN o vía
   supervisión), y Mi día está apagado para ADMIN en Abba. Opciones:
   pasarlo a SUPER_ADMIN, o poner a todos "a cargo de" él, y prender Mi día
   para ADMIN en Configuración → Permisos.
4. **Organigrama completo**: sólo está cargado el equipo comercial de Seba.
5. **CVs**: ¿unificar la carpeta "RRHH- CV" (vacía) en "CVs"? ¿Guardar CVs
   que llegan por WhatsApp sin ticket de RRHH? (hubo 1 caso el 07/12).
6. "Cristina Ferraro" (minuta) vs. usuaria "Cristina Fornero".

### Limitaciones conocidas (no son bugs)

- Nadie carga duración en las notas (`estimatedMinutes` = 0 para todos):
  el "tiempo registrado en CRM" del reporte da 0 hasta que el equipo
  cargue duración de llamadas y reuniones.
- 48 tickets con SLA vencido al 14/12: aparecen todos como vencidos en Mi
  día y en el reporte; es dato real, no error.
- La actividad técnica (instalaciones, visitas) sólo se mide si se registra
  como ticket o tarea.
- **La UI de todo lo anterior no se revisó en navegador**: se validó con
  `tsc`, `next build`, scripts contra la base real y las API en producción
  (401 sin sesión). La primera tarea de quien retome es la checklist de la
  sección 5 con un usuario real.

### Mejoras posibles (no pedidas, no urgentes)

- Generar las fotos de `ReporteDiario` en el cron también para días viejos
  (hoy se generan al abrir /reportes).
- `src/lib/quick-actions.ts` todavía cuenta `/clientes` como acción
  "clientes" (inofensivo: redirige).

---

## 5. Dónde probar (checklist)

Entrar a crm.justcreate.com.ar con un usuario de Abba de cada rol relevante
(SUPER_ADMIN, ADMIN, SELLER = Emmanuel o Dino, Seba como supervisor).
Las pruebas que crean datos se hacen con nombres "PRUEBA …" y se borran al
terminar.

### Empresas y clientes (punto 1)
- [ ] El menú muestra **"Empresas y clientes"** y ya no "Clientes".
- [ ] `/clientes`, `/clientes/<id>`, `/clients` redirigen a Empresas.
- [ ] Pestañas Todas / Clientes / Prospectos / Proveedores cambian la lista
      y el total; combinan con estado comercial, "con alerta" y búsqueda.
- [ ] SELLER: "Sólo mi cartera" filtra por dueño; al entrar por
      `/empresas?tipo=clientes` viene tildado.
- [ ] Exportar respeta los filtros.
- [ ] Ficha: cambiar estado comercial y alerta interna; la alerta se ve
      como banner y en la lista.
- [ ] Ficha → Seguimiento: Actividad, Oportunidades (link al pipeline),
      Tickets, Tareas (crear, completar, borrar).
- [ ] Un TECHNICIAN con el módulo "Clientes (en Empresas)" prendido y
      "Empresas" apagado igual entra a `/empresas`.
- [ ] Buscador del header → resultado empresa abre `/empresas/<id>`.

### Cotizador y pipeline (punto 10)
- [ ] Cotizar a cliente existente → cotización con empresa + oportunidad
      con empresa y contacto + nota en la ficha.
- [ ] "Cliente nuevo" Empresa con nombre parecido a una existente → avisa
      duplicado y reusa.
- [ ] "Cliente nuevo" Particular → crea empresa CONSUMIDOR_FINAL.
- [ ] No deja usar "ABBA SEGURIDAD" ni nombres comodín como cliente.
- [ ] No pasa al paso 3 sin cliente; ya no existe "Email directo".
- [ ] Borrar una cotización → su oportunidad auto-generada se borra (o toma
      el monto de otra cotización; si fue cargada a mano, avisa).

### Mi día, vencidas, equipo (puntos 2, 3, 4)
- [ ] Mi día: vistas mes / semana / día con contador por día, indicadores.
- [ ] Seba ve el equipo (él + Emmanuel + Dino); un vendedor sólo se ve a sí.
- [ ] Dashboard muestra la alerta de vencidas; no desaparecen hasta resolver.
- [ ] Reasignar una tarea → comentario "[Historial] Reasignada…".
- [ ] Completar una tarea vencida → "[Historial] Resuelta con N días de atraso".
- [ ] Configuración → Usuarios: Sector y "A cargo de"; no permite ciclos.

### Reportes (punto 5)
- [ ] `/reportes`: rango, persona, sector, "comparar con período anterior".
- [ ] Rango largo con días sin foto → puede salir "incompleto" + Recargar.
- [ ] SUPER_ADMIN puede fijar/quitar la referencia de minutos; nadie más.
- [ ] Cron en seco (no escribe ni manda):
      `curl -H "Authorization: Bearer $CRON_SECRET"
      "https://crm.justcreate.com.ar/api/cron/reporte-diario?dryRun=1"` →
      `wouldSend` con Oscar y Seba. (`CRON_SECRET` está en las env de Vercel;
      no imprimirlo.)
- [ ] Lunes 15/12 09:00: confirmar con Oscar y Seba que llegó el mail.

### Tickets, servicios, accesibilidad, portal (puntos 7, 9, 12, 13)
- [ ] Ticket → tarjeta Sector → Derivar a otra área con responsable → mail
      al responsable, historial en el ticket, métricas en /reportes.
- [ ] Servicio recurrente: promoción (meses + importe), primer cobro,
      aumentos programados; la ficha muestra "Este mes" correcto.
- [ ] Facturación automática en seco: `GET
      /api/cron/invoice-automation?dryRun=1` (mismo header) → en
      `wouldCreate` el abono figura con el importe vigente del mes (promo o
      tramo), y un abono en mes de promo a 0 directamente no aparece.
- [ ] Mi perfil → "Texto grande"; foco visible con Tab; contraste en modo
      claro y oscuro.
- [ ] Empresa → Portal: crear acceso por número de abonado → "Enviar por
      WhatsApp" y "Copiar mensaje".

---

## 6. Dónde está cada cosa (índice rápido)

| Necesito… | Archivo |
|---|---|
| Permisos por módulo | `src/lib/modules.ts` |
| Menú | `src/components/layout/sidebar.tsx` |
| Guard de rutas por rol | `src/components/layout/app-shell.tsx` |
| Sectores / supervisión | `src/lib/areas.ts`, `src/lib/equipo.ts` |
| Indicadores de actividad | `src/lib/actividad.ts` |
| Estado comercial | `src/lib/estado-comercial.ts`, `src/components/empresas/estado-comercial.tsx` |
| Lista y ficha de empresa | `src/app/(dashboard)/empresas/page.tsx`, `src/app/(dashboard)/empresas/[id]/page.tsx`, `src/app/api/empresas/**` |
| Seguimiento en la ficha | `src/components/empresas/empresa-seguimiento.tsx` |
| Cotizador | `src/app/(dashboard)/cotizador/page.tsx`, `src/lib/cotizacion-*.ts`, `src/app/api/cotizador/**` |
| Reporte diario | `src/lib/reporte-diario.ts`, `src/app/api/cron/reporte-diario/route.ts` |
| Reportes | `src/lib/reportes-agregado.ts`, `src/app/api/reportes/**`, `src/app/(dashboard)/reportes/page.tsx` |
| Precio vigente de un abono | `src/lib/servicios-recurrentes.ts` |
| Derivaciones | `src/app/api/tickets/[id]/derivar/route.ts`, `src/components/tickets/ticket-derivaciones.tsx` |
| Accesibilidad | `src/app/globals.css`, `src/store/theme-store.ts` |
| Auditoría de cotizaciones | `scripts/abba-auditoria-cotizaciones.ts` |
| Crons | `vercel.json`, `src/app/api/cron/**`, `src/lib/cron-auth.ts` |
