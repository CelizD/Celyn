# Especificación de pruebas y matriz de aceptación

**CELYN · documentación técnica v1.0 | 09-12-2026 (Tijuana)**

**Estado:** propuesta para revisión y aprobación; no acredita implementación nueva. Base: [v0.1.1](https://github.com/CelizD/Celyn/tree/v0.1.1), commit `72964751b96d12e116e1a40e5975bafc00c4f57faf2f7dbf84076e11010dc9a3`.

## Entornos
CI Node 22: Ubuntu, Windows, macOS. Pruebas en KERN_HOME temporal, puertos aislados, sin credenciales reales ni directorios personales. Fixtures sintéticas y servicios SQL efímeros. No usar red pública para pruebas de seguridad.
| ID | Bloque | Escenario verificable | Resultado obligatorio |
|---|---|---|---|
| AT-01 | 06.01 | PR con check fallido; versionado | Merge bloqueado; metadata coherente |
| AT-02 | 06.02 | Bind externo sin token; cookie expirada; origen hostil | Arranque rechazado; 401/403 |
| AT-03 | 06.03 | WebView no confiable llama IPC; daemon falso en puerto | IPC rechazado; daemon no reutilizado |
| AT-04 | 06.04 | Invitado conectado y revocado | WS cerrado sin esperar vencimiento |
| AT-05 | 06.05 | Keychain indisponible; migración desde texto plano | No persistir secreto inseguro; datos preservados |
| AT-06 | 06.06 | JSON excesivo, inválido, WS masivo | 413/400/cierre controlado; servicio sigue vivo |
| AT-07 | 06.07 | Interrupción durante escritura, backup corrupto, disco lleno | Recuperación o error visible; original preservado |
| AT-08 | 06.08 | SCA, secretos, SAST, SBOM | Sin crítico/alto sin excepción válida; artefactos |
| AT-09 | 06.09 | Fallo E2E desktop en cada plataforma | CI rojo y publicación bloqueada |
| AT-10 | 06.10 | Instalador firmado, alterado o de procedencia inválida | Válido aceptado; alterado rechazado |
| AT-11 | 06.11 | Actualizar v0.1.1 a candidata | Layouts, CLI y licencia compatibles |
| AT-12 | 06.12 | Revisar guías contra versión empaquetada | Sin contradicciones; links operativos |
| AT-13 | 06.13 | Suite completa y smoke en máquinas limpias | Evidencia reproducible y acta |
## Comandos base
npm ci; npm run typecheck; npm test; npm run build; npx playwright install --with-deps chromium (Linux); npm run e2e; npm ci --prefix desktop; npm run e2e:desktop (en Linux, xvfb-run -a). npm run dist en matriz. Ejecutar también npm audit en raíz y desktop con fuente actualizada. 
## Registro de evidencia
ID, commit, SO, runtime, comando, fecha, resultado, log/URL, responsable, excepción y vencimiento. Pruebas omitidas no cuentan aprobadas. Estado hoy: AT-01 a AT-13 no ejecutadas como suite F06; CI #54 verde es evidencia histórica de base.
