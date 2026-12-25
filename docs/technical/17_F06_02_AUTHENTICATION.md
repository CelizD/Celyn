# F06.02 — Autenticación, sesiones y acceso remoto (primer incremento)

Estado: implementación parcial; no cerrar AT-02. Base main: 6be74d7. F06.01 PR #2 integrado tras CI #61/#62; protección efectiva y rama predeterminada pendientes (no accesibles en el conector y navegador sin sesión administrativa).

## Implementado
- Rechazo de bind no loopback si el token falta, contiene espacios o tiene menos de 16 caracteres (longitud mínima; no certifica entropía).
- La cookie contiene un identificador aleatorio de sesión, no el token maestro. Duración absoluta 8h, máximo 256 sesiones y revocación al reiniciar daemon. WS autenticado por cookie comprueba expiración.
- Solo una petición GET autenticada con token válido fuera de API y recursos públicos puede iniciar cookie y redirección.
- Regresiones unitarias y E2E de cookie, bind y recurso público.

## Pendiente y límites
TLS/HTTPS o túnel acreditado, cookie Secure en transporte cifrado, invitaciones de un uso sin token maestro en URL, inactividad, rotación explícita y revisión de política de origen. Se conserva compatibilidad HTTP LAN/CLI y el token en URL actual: no exponer a internet. No se declara SEC-005 corregida completamente. Pruebas CI pendientes.
