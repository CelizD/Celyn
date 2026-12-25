# F06.02 — TLS obligatorio, origen y gobernanza

Candidato en PR #4; no acredita cierre ni fusión.

## Transporte y autenticación
- HTTP solo en bind loopback. Todo bind no loopback exige KERN_TOKEN de longitud mínima, KERN_TLS_CERT, KERN_TLS_KEY y KERN_TLS_HOST; errores de configuración/certificado bloquean arranque.
- HTTPS directo TLS >=1.2; WSS mismo servidor. No se confía en cabeceras X-Forwarded-Proto. HSTS en HTTPS, sin cachear intercambios de credenciales.
- Certificado PEM y clave privada externa, nombre de red correspondiente al SAN y resolución DNS, cadena confiable en todos los clientes. Nada de desactivar validación. Sin certificado no se habilita LAN.
- Secure, HttpOnly y SameSite=Strict en cookies, sesiones opacas anteriores. Token en query solo por conexión loopback; QR solo invitación temporal HTTPS. HTTP local es una excepción de desarrollo; no se permite LAN HTTP.
- Host allowlist incluso cuando hay token; origen exacto esquema/host/puerto, rechaza rutas, origen cruzado y CSRF sin Origin en operaciones con cookie. Visor WS también valida host.
- Electron local sigue funcionando; configuración LAN heredada sin TLS vuelve a local. Para LAN usa nombre TLS configurado y verificación estándar de certificados.

## Pruebas
E2E genera certificado temporal exclusivamente para pruebas y lo confía explícitamente en el cliente Node, sin desactivar validación. Comprueba arranque sin TLS rechazado, HTTPS, cookie Secure, HSTS, origen/esquema/host inválido, invitación y reutilización. Desktop prueba migración segura sin TLS. CI Windows, macOS y Linux no tolera fallos de escritorio.

## Protección de main (pendiente administrativa)
El PR #4 base pasó CI #69/#70; permanece abierto. No se dispone de sesión administrativa en navegador ni credenciales gh; el conector no ofrece edición de reglas. No confundir checks bloqueantes con branch protection efectiva.
Configuración objetivo GitHub: Settings > General, rama predeterminada main; Settings > Rules > Rulesets, regla activa para refs/heads/main, no bypass, pull request obligatorio, checks check y portable (windows-latest), portable (macos-latest), bloquear force push y eliminación. Exigir rama actualizada y verificar el resultado con una prueba de merge bloqueado AT-01. Evitar exigir aprobación de terceros hasta disponer de un revisor independiente.
No declarar F06.01 cerrada ni producción aprobada hasta verificar configuración real y CI completo. Certificados y operación real por el propietario pendientes.
