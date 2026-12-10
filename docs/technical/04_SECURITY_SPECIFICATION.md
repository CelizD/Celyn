# Especificación de seguridad y modelo de amenazas

**CELYN · documentación técnica v1.0 | 09-12-2026 (Tijuana)**

**Estado:** propuesta para revisión y aprobación; no acredita implementación nueva. Base: [v0.1.1](https://github.com/CelizD/Celyn/tree/v0.1.1), commit `72964751b96d12e116e1a40e5975bafc00c4f57faf2f7dbf84076e11010dc9a3`.

## Activos y adversarios
Activos: credenciales, archivos, terminal, historial, worktrees, licencias, actualizaciones. Adversarios: web externa, usuario invitado, atacante de red, plugin malicioso, dependencia comprometida y proceso local no confiable. El propietario local tiene acceso al SO; un administrador del SO no es aislado por Celyn.
| Amenaza | Control requerido | Evidencia esperada |
|---|---|---|
| Daemon abierto | Rechazar bind no loopback sin autenticación; TLS/túnel aprobado | AT-02 |
| Robo de sesión | Tokens aleatorios, expiración, rotación, cookies seguras, no URL persistente | AT-02 |
| DNS rebinding/CSRF | Host allowlist, origen completo y política para clientes sin Origin | AT-02 |
| Invitado mantiene acceso | Vincular conexiones a sesión y cerrar en revocación | AT-04 |
| Renderer comprometido | Sandbox, CSP restrictiva, IPC mínimo, navegación segura | AT-03 |
| Robo de secretos | AEAD, keychain, no fallback plano silencioso, migración segura | AT-05 |
| Agotamiento de recursos | Límites HTTP/WS, PTY, sesiones y tiempo | AT-06 |
| Actualizador comprometido | Firma, hashes, procedencia, verificación antes de instalación | AT-10 |
| Plugin no confiable | Consentimiento explícito, origen documentado; no fingir sandbox | AT-03 |
| Manipulación de auditoría | Rotación, permisos, eventos de error, integridad verificable | AT-07 |
## Política de acceso
Modo local: bind loopback; validar host/origen y autenticar cliente desktop por credencial efímera. Modo LAN: opt-in explícito, sesión autenticada, nada de HTTP inseguro por defecto. Modo invitado: lectura limitada a una terminal, sin escritura, exportaciones o API general. No prometer roles empresariales presentes.
## Reglas propuestas
Token aleatorio >=128 bits; intercambio de invitación de un uso, caducidad corta (propuesta 5 min); sesión remota propuesta 8 h y expiración inactiva 30 min; rotación invalida todas las sesiones antiguas; redacción antes de logs. Los valores son propuestas y deben probarse. HTTPS con certificado válido o túnel confiable; nunca recomendar abrir el puerto al internet.
## Secretos
No guardar contraseña SQL en layouts; migrar sin mostrar valores. Si keychain falla, deshabilitar guardado de secretos hasta desbloqueo seguro; nunca sobrescribir cifrado con texto plano. Verificar permisos y comportamiento por OS.
## Vulnerabilidades
SEC-001 a 009 en auditoría. Reporte privado según SECURITY.md. Cierre exige prueba de regresión, revisión, CI y evidencia de remediación. No se certifica ausencia de CVE.
