# ABBA — mejoras de la reunión con Sebastián Pierini (dic. 2026)

Relevamiento de los 15 puntos contra lo que ya existe en el CRM, qué se hizo,
qué falta y qué está bloqueado. **Para retomar el trabajo, empezar por
[ABBA-HANDOFF.md](ABBA-HANDOFF.md)**; este archivo queda como registro del
análisis. Org de Abba: `4e5924f4-850b-407e-9853-6e22d5eaf54c`.

Regla para todo lo que sigue: la base de Supabase es **compartida entre
tenants** → cambios de schema sólo aditivos/nullable, `db:push` antes del
deploy, nunca `--accept-data-loss`.

---

## Estado al 14/12/2026 (publicado)

| # | Pedido | Estado | Dónde |
|---|---|---|---|
| 1 | Empresas/Clientes unificados, semáforo, alertas | Hecho | Un solo ítem "Empresas y clientes" con pestañas Todas/Clientes/Prospectos/Proveedores; /clientes redirige. Ficha con estado + alerta interna + resumen + Seguimiento (actividad, oportunidades, tickets, tareas) |
| 2 | Mi día | Hecho | Calendario mes/semana/día, indicadores por perfil, vencidas persistentes, vista de equipo |
| 3 | Gerente Comercial / Supervisor | Hecho | Configuración → Usuarios: Sector + "A cargo de". Seba = Comercial, Emmanuel y Dino a cargo de Seba |
| 4 | Tareas vencidas | Hecho | Quedan en Mi día y Dashboard hasta resolverse; historial automático al reasignar y al resolver con atraso |
| 5 | Reporte diario 09:00 + Reportes | Hecho | Cron `reporte-diario` (lun–vie 09:00), destinatarios Oscar y Seba; sección /reportes. Referencia de horas configurable y apagada |
| 6 | Suscripciones Mercado Pago | Bloqueado | Falta cuenta/credenciales de MP de Abba (hoy el cobro online está atado a Just Create) |
| 7 | Promos y aumentos programados | Hecho | Formulario de servicio: promoción, primer cobro, aumentos; la facturación automática los respeta |
| 8 | ARCA | Bloqueado | Certificado digital, punto de venta y validación del contador |
| 9 | Accesos al portal | Hecho (parcial) | Compartir acceso por WhatsApp / copiar al crearlo. El resto ya existía |
| 10 | Cotizador y Pipeline | Hecho | Ver detalle abajo. Pendiente: decidir qué hacer con 4 oportunidades fantasma y las 27+29 cotizaciones mal asignadas |
| 11 | RRHH digital / VigiControl | Bloqueado | Faltan las planillas reales y el acceso/export de VigiControl |
| 12 | Derivaciones entre áreas | Hecho | Ticket → tarjeta "Sector" → Derivar; métricas por sector en Reportes |
| 13 | Accesibilidad | Hecho | Más contraste, foco visible, mínimo 12 px, "Texto grande" en Mi perfil |
| 14 | Asistente físico IA | Bloqueado | Modelo del dispositivo |
| 15 | CVs | Investigado | No se perdió nada: 101 CVs en la carpeta "CVs"; "RRHH- CV" siempre estuvo vacía. 1 CV llegó por WhatsApp sin ticket |

Hallazgo del reporte: nadie carga duración en las notas (tiempo registrado
en CRM = 0 para todos), así que la comparación jornada vs. CRM recién sirve
cuando el equipo empiece a cargar la duración de llamadas y reuniones.

---

## Hecho en esta rama (`feature/abba-cotizador-sin-huerfanas`)

### 10. Cotizador y Pipeline (crítica)

Diagnóstico en la base (14/12):

| Problema | Dato real |
|---|---|
| Cotizaciones sin empresa | 27 de 102 |
| Cotizaciones a nombre de **ABBA SEGURIDAD** (el "AVA" de la minuta) | 29 (Seba destinatario en 15) |
| Oportunidades abiertas cuya cotización ya se borró | 4 — USD 3.175,94 de proyección falsa |
| Oportunidades auto-generadas sin empresa ni contacto | 17 de 62 |

Causas: pestaña "Email directo" (cotización sin cliente); "Cargar cliente
nuevo" creaba sólo un contacto suelto; contacto "Particular" sin empresa; la
oportunidad la creaba el navegador con 3 pedidos sueltos sin contacto; borrar
una cotización no tocaba su oportunidad.

Cambios:
- `src/lib/cotizacion-destinatario.ts` — toda cotización queda atada a una
  Empresa real: busca por nombre normalizado (sin tildes/puntuación/SRL/SA),
  reusa en vez de duplicar, crea Empresa `EMPRESA` o `CONSUMIDOR_FINAL`
  (particulares), asocia/crea el contacto. Rechaza la empresa propia y
  nombres comodín ("Consumidor final", "Sin nombre", etc.).
- `POST /api/cotizador/send` — resolver + cotización + oportunidad (con
  empresa y contacto) + nota en la ficha en **una transacción**.
- `POST /api/cotizador/cliente` — alta de cliente desde el cotizador (misma lógica).
- `DELETE /api/cotizaciones/[id]` — la oportunidad auto-generada por esa
  cotización se borra (lo hablado pasa a la ficha); si hay otras cotizaciones,
  toma el monto de la más reciente; si la cargaron a mano, se avisa.
- "Asignar cliente" (PATCH cotización) — sin duplicados y sin empresa propia.
- Cotizador: sin "Email directo"; cliente nuevo Particular/Empresa con aviso
  de posibles duplicados; no avanza al paso 3 sin cliente.
- `scripts/abba-auditoria-cotizaciones.ts` — lista huérfanas, a nombre propio
  y fantasmas; `--limpiar-pipeline` borra las 4 fantasmas (**no corrido**).

Pendiente de decisión: reasignar a mano las 27 huérfanas y las 29 de ABBA
SEGURIDAD (sólo Abba sabe quién es el cliente real).

### 15. Currículums (sólo investigación, nada modificado)

- **No se perdió nada**: 101 CVs en Documentos → carpeta **"CVs"**, los 101
  archivos responden en Storage, no hay pedidos de borrado.
- Causa probable de "desaparecieron": existe otra carpeta **"RRHH- CV"**
  (creada a mano el 23/10) que está **vacía**. Los CVs automáticos van a "CVs"
  (creada 26/10). Si Seba busca en "RRHH- CV", no ve nada.
- Hueco real: un CV que llegó por WhatsApp el 07/12 ("CV Doc1.pdf") no se
  guardó porque esa conversación no tenía ticket de RRHH (el guardado
  automático sólo corre al derivar a RRHH).
- Propuesta (necesita OK): unificar en una sola carpeta y guardar adjuntos
  tipo CV aunque no haya ticket.

---

## Pendiente, por fases

### Fase 1 — sin bloqueos

**4. Vencidas persistentes.** Hoy: `Task` ya guarda responsable y
`completedAt`. Mi día trae tareas paginadas (50) y no distingue vencidas;
el Dashboard no las muestra fijas. Hacer: endpoint de vencidas sin paginar
(tareas + tickets con SLA vencido + oportunidades con cierre vencido),
badge "Vencida hace N días" en Dashboard/Mi día/Tareas/Pipeline, link directo,
historial (ActivityLog). No vencen solas: salen sólo al resolverse.

**2. Mi día como centro diario.** Hoy: tareas + tickets + asistencia, sin
calendario. Ojo: **Mi día está deshabilitado para el rol ADMIN en Abba**
(ModulePermission) — Oscar y Mauro no lo ven. Hacer: calendario mes/semana/
día con contador por día, KPIs por perfil, alertas fijas de vencidas. Para el
gerente, KPIs consolidados del equipo (depende de 3).

**1. Ficha integral de Empresa.** Ya hay un solo modelo (`Empresa.isCliente`,
3 filas legacy en `Client`). Hacer: `Empresa.estadoComercial`
(LEAD / NEGOCIACION / ACTIVO / NO_APTO, nullable, backfill derivado de
isCliente + deals abiertos), semáforo, `alertaInterna`, pestañas con
contactos, notas, cotizaciones, actividades, agenda, pipeline, servicios e
historial. /clientes pasa a ser Empresas filtrado por estado.

**13. Accesibilidad.** Subir tipografía base y contraste de
`--color-text-subtle`, foco visible, tamaño de controles y barra lateral.
Opción "texto grande" por usuario. Sin rediseño.

### Fase 2 — necesita el organigrama de Abba

**3. Gerente Comercial / Supervisor.** Recomendación: NO un valor nuevo de
`Role` (rompería los rangos de `canAccess` en ~100 rutas), sino jerarquía
aparte: `User.area` (COMERCIAL / OPERACIONES_FINANZAS / RRHH / TECNICA /
SEGURIDAD_FISICA) + `User.supervisorId`. El supervisor ve la actividad de
quienes tiene a cargo, sólo de su área. Seba = supervisor comercial.

**12. Derivaciones.** Sobre Ticket: área origen/destino + tabla
`TicketDerivacion` (de, a, responsable, fecha, estado, resolución) y
métricas por sector (cantidad y tiempo de resolución). Usa las mismas áreas de 3.

**5. Reporte diario 09:00 (muy alta).** Base existente: notas con
`estimatedMinutes` (llamadas, reuniones), cotizaciones, facturas, tareas,
tickets, legajos, asistencia (entrada/salida = tiempo de jornada), cron
idempotente (`CronRun`) y mail por org. Hacer: cron 12:00 UTC (09:00 AR),
snapshot `ReporteDiario` por día, mail a Oscar Ale y Seba, sección
/reportes con filtros e histórico. "Tiempo registrado en CRM" (minutos
cargados) separado de "tiempo de jornada" (asistencia). El umbral de 4 h
queda **configurable y apagado** hasta que lo valide la dirección.
Actividad técnica (instalaciones, visitas, mantenimientos) sólo se puede
medir si se registra: definir dónde (tickets/tareas con tipo).

### Fase 3 — cobros y facturación

**7. Servicios recurrentes.** Ya existe `ServicioRecurrente` (monto, ciclo,
vencimiento, inicio, estado, abonado, dealer) y `AjusteAbono` (IPC). Falta:
descripción, condiciones, período promocional (meses, importe promo, fecha
de primer cobro), tramos de precio programados (`ServicioTramoPrecio`).
El cron de facturación debe respetar primer cobro y tramos.

**6. Mercado Pago suscripciones.** Ya existe preapproval + webhook +
idempotencia (`Payment @@unique`), pero con **un solo juego de credenciales
(Just Create) y el candado `PAYMENTS_ORG_IDS`** que deja afuera a Abba.
Hace falta el "Nivel 2": credenciales MP por organización (cifradas) y
webhook ruteado por org. API verificada (docs MP, dic. 2026):
- Bonificación de N meses → `auto_recurring.free_trial` (meses); sólo al crear.
- Aumentos → `PUT /preapproval/{id}` con `transaction_amount`; no se puede
  si está pausada; la moneda no cambia; aplica a cobros futuros.
- Importe promocional ≠ 0 no existe nativo → crear con importe promo y
  programar el PUT al nuevo importe antes del cobro.
- `start_date` sólo modificable mientras está `pending`.
- Estados API: pending / authorized / paused / cancelled (+ estado de cada cobro).
Comisiones: ya se registra el neto en `Payment`.

**8. ARCA.** ⚠️ **No existe integración con ARCA/AFIP en el CRM** — la
facturación usa numeración interna (`F-00000123`), sin CAE. Hay que
construirla (WSAA + WSFEv1): certificado de Abba, punto de venta habilitado
para web services, tipos de comprobante. Idempotencia: guardar
ptoVta/tipo/número/CAE con unique, y ante reintento consultar
`FECompConsultar` antes de re-emitir. Validar con el contador de Abba.

### Fase 4 — dependen de terceros

**11. RRHH / seguridad física.** Ya existe legajo de vigilador (datos,
cursos, turnos manuales, carnet, documentos). Faltan objetivos, horarios,
vacaciones, recorridas e historial de asignaciones — **esperar las planillas
de Abba** (no inventar campos). VigiControl: pedir documentación/API o
formato de exportación.

**9. Portal de clientes.** Ya existe portal (`/portal`, rol CLIENTE, login
por número de abonado) y el abono ya guarda abonado + dealer. Falta botón
"Generar acceso" desde el servicio, link copiable y WhatsApp. Aclarar si el
"usuario del portal" es el de este CRM o el de la plataforma de monitoreo.

**14. Asistente físico.** No empezar hasta tener el equipo. Se puede dejar
un endpoint de "resumen del día" que reusa Mi día.

---

## Preguntas para Abba / Juan

1. Organigrama: quién reporta a quién y el área de cada usuario.
2. ¿Las 4 oportunidades fantasma se borran? (`--limpiar-pipeline`)
3. ¿Quién reasigna las 27 huérfanas y las 29 de ABBA SEGURIDAD?
4. Credenciales Mercado Pago de Abba y acuerdo de que el CRM las guarde.
5. ARCA: certificado, punto de venta, contador.
6. "Cristina Ferraro" (minuta) = usuaria "Cristina Fornero" (rol Técnico, sólo Legajos)?
7. Portal (punto 9): ¿este CRM o la plataforma de monitoreo?
8. CVs: ¿unificar "RRHH- CV" en "CVs"?
9. ¿Habilitar Mi día para el rol Administrador?
