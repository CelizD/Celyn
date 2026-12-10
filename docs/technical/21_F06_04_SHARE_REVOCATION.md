# F06.04 — Visor y revocación activa (AT-04)

Base: PR #5 integrado en main, commit 79e327730743342d6cce8cdafb4b5d7eddbd1fa3021314d059d0ef55115f82ca.
Candidato a revisión; no acredita fusión ni cierre.

- Enlaces aleatorios de 256 bits, duración 1–1440 minutos validada, máximo 100 enlaces y 10 sockets por enlace. Solo disponibles con autenticación del propietario; TLS requerido para acceso remoto por F06.02.
- Registro del enlace incluye identificador administrativo independiente de la credencial. El listado no devuelve tokens. POST revoke acepta shareId, token legado o un objeto vacío para revocar todos; entradas ambiguas inválidas no revocan nada.
- Cada socket se suscribe al ciclo de vida del enlace. Revocación selectiva/global, expiración exacta y cierre de la terminal eliminan credenciales y desuscriben inmediatamente a los invitados; cierre WS 1008. No hay acceso tras reconexión.
- El visor nunca entra al conjunto de clientes propietarios, solo recibe ready/output/exit de una terminal; ignora mensajes de escritura, resize, kill y create. El token de invitado no autoriza API general ni WS de propietario.
- Verificación Host/Origin, rechazo de credenciales ambiguas, no-store en /s/, redacción de rutas de enlace en auditoría, descarte de texto pendiente al desconectar. Límite de backpressure del visor (512 KiB).
- AT-04: pruebas unitarias con reloj simulado en límite exacto, revocación selectiva/global, límite y cierre; E2E con múltiples invitados, rechazo de token en API, reconexión denegada, revocación activa y cierre de terminal. Regresión de redacción.
- Los enlaces son capacidades reutilizables hasta su revocación/caducidad, no cuentas de identidad individual. No se puede retirar datos ya enviados/visibles. Redacción heurística no garantiza eliminar todo secreto. E2E de expiración usa el mismo callback de revocación probado con reloj simulado. Protección administrativa de main y producción siguen pendientes.
