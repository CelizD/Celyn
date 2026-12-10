# Contratos de API, WS e IPC

**CELYN · documentación técnica v1.0 | 09-12-2026 (Tijuana)**

**Estado:** propuesta para revisión y aprobación; no acredita implementación nueva. Base: [v0.1.1](https://github.com/CelizD/Celyn/tree/v0.1.1), commit `72964751b96d12e116e1a40e5975bafc00c4f57faf2f7dbf84076e11010dc9a3`.

## Compatibilidad
Actualmente rutas /api/* y /ws sin versión explícita; durante F06 conservar contratos existentes o documentar adaptadores. Lo siguiente especifica comportamiento objetivo, no endpoints nuevos ya existentes.
| Ruta actual | Método | Acceso objetivo | Contrato |
|---|---|---|---|
| /api/info | GET | local/autenticado | Estado mínimo sin secretos; identidad daemon verificable |
| /api/layouts | GET | propietario | Lista nombres válidos |
| /api/layout/:name | GET/PUT | propietario | Layout JSON versionado; nombre válido; error 404 |
| /api/agents | GET/POST | propietario | Configuración validada; límites concurrentes |
| /api/agent/:id/:op | Según operación | propietario | Acciones de escritura solo POST; ID y op permitidos |
| /api/share | GET/POST | propietario | Crear con id, minutes, redact; listar sin exponer token innecesario |
| /api/share/revoke | POST | propietario | Revocar token o todos; desconexión inmediata |
| /api/secrets | GET/PUT | propietario | GET solo metadata; PUT valores protegidos |
| /api/http | POST | propietario | URL/protocolo válido; tiempo y tamaño máximos |
| /api/sql | POST | propietario | Conexión explícita; límites; no secretos en error |
| /api/audit | GET | propietario | Límite paginado y validado |
| /ws | upgrade | propietario o invitado | Validar Host/Origin/credencial; enviar capacidades por conexión |
## Errores
Contrato objetivo JSON: code estable, message seguro, requestId, details opcional no sensible. 400 entrada inválida; 401 falta de autenticación; 403 permiso/origen; 404 recurso; 409 conflicto; 413 demasiado grande; 429 límite; 500 error interno. No devolver stack traces ni tokens. 
## WS
Separar negociación, mensajes de terminal y visor. Validar esquema antes de despachar, limitar tamaño y frecuencia, cerrar sesión inválida. Invitado nunca recibe difusiones generales ni puede escribir. Probar reconexión, expiración, revocación y backpressure.
## IPC
Actual: kern:lan-get, kern:lan-set, kern:check-updates, evento kern:quick-capture. Validar senderFrame y origen exacto, limitar valores booleanos, no exponer ipcRenderer genérico. Rechazar llamadas de WebView externo.
## Versionado
Documentar cambios incompatibles y pruebas de cliente antiguo. Inventariar rutas restantes antes de formar una especificación OpenAPI exhaustiva; este documento no inventa esquemas de endpoints no inspeccionados.
