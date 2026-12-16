# Asistentes IA (conector MCP)

JustCRM se puede usar desde Claude, ChatGPT, Gemini y cualquier cliente MCP
remoto. Cada persona conecta su asistente con **su propio usuario del CRM**:
el asistente ve y hace exactamente lo que esa persona puede en la app.

- URL del conector: `https://crm.justcreate.com.ar/api/mcp`
- Gestión y revocación: **Mi perfil → Asistentes IA** (`/mi-perfil/asistentes-ia`).
  ADMIN y SUPER_ADMIN ven y revocan además los de su equipo (también desde Configuración).

## Cómo funciona

| Pieza | Dónde |
|---|---|
| Servidor MCP (spec 2026-07-28 y clientes 2025-xx sin estado) | `src/app/api/mcp/route.ts`, `src/lib/mcp/server.ts` |
| Herramientas (26) | `src/lib/mcp/tools/*.ts` |
| Servidor de autorización OAuth 2.1 propio | `src/app/api/oauth/*`, `src/app/oauth/authorize/page.tsx`, `src/lib/mcp/{tokens,authorize,oauth-clients}.ts` |
| Descubrimiento | `/.well-known/oauth-protected-resource[/api/mcp]` (RFC 9728), `/.well-known/oauth-authorization-server` (RFC 8414), por rewrite en `next.config.js` |
| Auditoría y conexiones | tablas `McpCliente`, `McpCodigo`, `McpConexion`, `McpActividad` |

**Misma lógica que la app.** Las herramientas no tocan la base por su cuenta:
llaman en proceso a los mismos handlers de `src/app/api/**` que usa la pantalla,
con la identidad del token puesta en `getCurrentUser()` (AsyncLocalStorage,
`src/lib/mcp/context.ts`). Permisos por rol, módulos, alcance "sólo lo mío",
validaciones, historial y avisos por mail son los de siempre. Sólo hay
GET/POST/PATCH en la lista cerrada de `src/lib/mcp/dispatch.ts`: **ningún DELETE**.

**Organización.** Si la persona está en una sola, se usa esa. Si está en más de
una, toda herramienta (salvo `organizaciones` / `elegir_organizacion`) responde
con la lista y el asistente tiene que preguntar. La elección dura 12 h sin uso.

**Confirmación.** Toda escritura se hace en dos pasos: la primera llamada
devuelve una vista previa ("todavía NO se guardó nada") y un código firmado
(HMAC sobre conexión + organización + herramienta + argumentos exactos, vence
en 10 min). Sólo con ese código se ejecuta, una única vez (clave única en la
auditoría). Si cambia un dato, el código deja de servir.

**Registro.** Cada consulta, vista previa, cambio y rechazo queda en
`McpActividad` con persona, organización, asistente ("Claude (claude.ai)"),
herramienta, resumen, id de lo creado e IP. Se ve en la pantalla Asistentes IA.

**Revocar.** El botón Revocar corta en el acto: el token se valida contra la
base en cada llamada. También se corta solo si el usuario se suspende, pierde
la organización o la organización se suspende.

### Protección contra abuso y pedidos grandes

En orden, de lo más barato a lo más caro (lo barato corta antes de tocar la base):

1. `MCP_DISABLED=1` → 503 inmediato (apagado de emergencia sin redeploy de código).
2. Por IP, en memoria: 180/min al MCP, 40/min a OAuth, 30/h a la pantalla de autorización.
3. Origin validado (sólo el propio dominio, Claude, ChatGPT, Gemini o `MCP_ALLOWED_ORIGINS`).
4. Forma del token por regex (basura → 401 sin consultar nada) y token frenado en memoria tras un 429.
5. Body: 64 KB al MCP, 16 KB a OAuth (se corta leyendo, no después). Sin lotes JSON-RPC, sin streams largos.
6. Por conexión, **atómico en la base** (misma consulta que valida el token): 60/min y 3000/día. Probado con 70 pedidos simultáneos: pasan exactamente 60.
7. Escrituras: 30 cada 10 min por conexión. Máximo 10 asistentes conectados por persona.
8. Cada herramienta: 20 s de timeout, listas paginadas (máx. 50) y respuesta recortada a 8000 caracteres.
9. Registro dinámico de clientes: 10/h por IP (en la base) y limpieza de registros sin uso a las 24 h.

Opcional y recomendado: en Vercel → Firewall, una regla de rate limit para
`/api/mcp` y `/api/oauth/*` (por ejemplo 300 pedidos/min por IP) para que una
avalancha ni siquiera despierte funciones.

### Seguridad OAuth

- OAuth 2.1 con PKCE S256 obligatorio, `resource` (RFC 8707), `iss` en la respuesta (RFC 9207).
- Clientes: CIMD (preferido por la spec: el `client_id` es una URL https que se
  descarga con protección anti-SSRF) y registro dinámico (RFC 7591) por compatibilidad.
  `private_key_jwt`, `client_secret_*` y clientes públicos.
- Tokens opacos con prefijo (`jcat_`, `jcrt_`…); en la base sólo el SHA-256.
  Access 1 h, refresh 30 días rotativo: reusar uno viejo revoca la conexión
  (60 s de gracia por reintentos de red). Reusar un código también.
- Pantalla de consentimiento: sólo con sesión del CRM, ticket firmado atado a
  persona + pedido, mismo origen obligatorio, no embebible (`frame-ancestors 'none'`).
  Un `redirect_uri` no registrado nunca redirige (no hay redirección abierta).
- `next` del login sólo acepta `/oauth/authorize?…`.

## Puesta en marcha

1. **Variables en Vercel** (Production; Preview sólo si querés probar ahí):
   - `MCP_SECRET`: 32+ caracteres al azar (`openssl rand -base64 48`). Sin esto el conector queda apagado.
     Cambiarlo invalida códigos de confirmación y pantallas de consentimiento abiertas (no las conexiones).
   - `MCP_PUBLIC_URL=https://crm.justcreate.com.ar`
   - Opcionales: `MCP_DISABLED=1` (pausa), `MCP_ALLOWED_ORIGINS`.
2. **Base**: con `.env` apuntando a producción:
   ```
   npx prisma db push
   npx tsx scripts/rls-mcp.ts
   ```
   Sólo agrega 4 tablas y 2 relaciones nuevas a `User`; no modifica datos existentes.
3. Deploy.

## Cómo probarlo

```bash
# descubrimiento
curl https://crm.justcreate.com.ar/.well-known/oauth-protected-resource/api/mcp
curl https://crm.justcreate.com.ar/.well-known/oauth-authorization-server
# sin token → 401 con WWW-Authenticate: Bearer resource_metadata="…"
curl -i -X POST https://crm.justcreate.com.ar/api/mcp -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

Prueba completa con un cliente real: **MCP Inspector**
(`npx @modelcontextprotocol/inspector`), transporte Streamable HTTP, URL del
conector, "Connect" → hace el flujo OAuth, te manda al login del CRM y a la
pantalla de permiso. Después: `tools/list`, `organizaciones`, `listar_tareas`,
`crear_tarea` (ver vista previa, confirmar) y revisar Mi perfil → Asistentes IA.

Checklist con un usuario de cada rol:
- Técnico: `listar_facturas` tiene que decir que no tiene permiso.
- Vendedor: `listar_tareas de=todas` sólo trae lo suyo.
- Alguien en dos organizaciones: la primera herramienta pide elegir.
- Revocar desde el CRM → el asistente recibe 401 y pide reconectar.

## Conectarlo en cada asistente

Los nombres de menú cambian seguido; si no coinciden, buscá "conector
personalizado" o "servidor MCP remoto".

- **Claude (claude.ai / app de escritorio)**: Configuración → Conectores →
  *Agregar conector personalizado* → nombre "JustCRM", URL del conector → Conectar.
  En planes Team/Enterprise lo agrega un owner y cada persona después hace "Conectar" con su usuario.
  **Claude Code**: `claude mcp add --transport http justcrm https://crm.justcreate.com.ar/api/mcp` y después `/mcp` para autenticar.
- **ChatGPT**: Configuración → Aplicaciones y conectores → Configuración avanzada →
  activar *Modo desarrollador* → *Crear* → URL del conector, autenticación OAuth.
  En Business/Enterprise lo habilita un admin del workspace.
- **Gemini**: en **Gemini CLI**, `gemini mcp add --transport http justcrm https://crm.justcreate.com.ar/api/mcp`
  (o en `settings.json`: `"mcpServers": { "justcrm": { "httpUrl": "https://crm.justcreate.com.ar/api/mcp" } }`)
  y `/mcp auth justcrm`. En **Gemini Enterprise** lo agrega un admin como conector MCP.
  La app de consumo de Gemini puede no permitir servidores MCP propios según el plan y el país.

## Operación

- Pausar todo: `MCP_DISABLED=1` en Vercel + redeploy (o el Firewall de Vercel bloqueando `/api/mcp`).
- Cortar a una persona: Revocar en Asistentes IA (o suspender su usuario).
- Ver qué pasó: Asistentes IA → Actividad, o la tabla `McpActividad`.
- Agregar una herramienta: definirla en `src/lib/mcp/tools/`, sumarla a `HERRAMIENTAS`
  en `server.ts` y, si usa una ruta nueva, agregarla a `RUTAS` en `dispatch.ts`
  (nunca DELETE). Siempre a través de los handlers de la app, no Prisma directo.
