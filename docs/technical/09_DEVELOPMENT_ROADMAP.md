# Hoja de ruta y entregables

**CELYN · documentación técnica v1.0 | 09-12-2026 (Tijuana)**

**Estado:** propuesta para revisión y aprobación; no acredita implementación nueva. Base: [v0.1.1](https://github.com/CelizD/Celyn/tree/v0.1.1), commit `72964751b96d12e116e1a40e5975bafc00c4f57faf2f7dbf84076e11010dc9a3`.

## F06 — seguridad y estabilización
| Bloque | Entregable | Dependencia | Gate | Estado (12-12-2026) |
|---|---|---|---|---|
| 06.01 | Ramas, versión, reglas, PR | aprobación ADR | AT-01 | Iniciado, no cerrado: PR #1 integrado; protección de `main` y AT-01 sin verificar (doc 16) |
| 06.02 | Autenticación, TLS, sesiones | 06.01 | AT-02 | Implementación parcial; AT-02 no cerrado (docs 17–19) |
| 06.03 | Electron, WebView, IPC | 06.02 | AT-03 | Integrado (PR #5); doc 20; cierre formal AT-03 sin registrar |
| 06.04 | Visor y revocación | 06.02 | AT-04 | Integrado (PR #6); doc 21; cierre formal AT-04 sin registrar |
| 06.05 | Vault y migración | 06.01 | AT-05 | Integrado (PR #7); doc 22; falta validación manual por SO; cierre AT-05 sin registrar |
| 06.06 | Esquemas y límites | 06.02 | AT-06 | Integrado (PR #8); doc 23; auditoría no totalmente limpia (11 moderadas en escritorio); cierre AT-06 sin registrar |
| 06.07 | Auditoría y persistencia | 06.05/06 | AT-07 | Integrado (PR #13); doc 24; CI verde en tres sistemas; falta validación manual de `fsync` y permisos en Windows; cierre AT-07 sin registrar |
| 06.08 | SCA/SAST/SBOM | 06.01 | AT-08 | Integrado (PR #16); doc 25; CI verde; triaje de innerHTML hecho (doc 31, sin revisor humano); sin CodeQL; cierre AT-08 sin registrar |
| 06.09 | CI obligatorio multiplataforma | 06.03/08 | AT-09 | Integrado (PR #17, doc 26); evidencia de fallo deliberado pendiente |
| 06.10 | Firma y actualizaciones | 06.09 | AT-10 | Integrado parcial (PR #18, doc 27); firma de código bloqueada por certificados del propietario |
| 06.11 | Marca compatible | 06.07 | AT-11 | Integrado parcial (PR #19, doc 28); falta prueba de actualización real |
| 06.12 | Guías actualizadas | 06.02–11 | AT-12 | Integrado parcial (PR #20, doc 29); falta revisión contra instalador |
| 06.13 | Validación integral y cierre | todos | AT-13 | Pendiente |
## Estado de avance (12-12-2026)
Fuente: historial de `main` y documentos 16–32 (informe consolidado: doc 30). Ningún gate AT-01 a AT-13 está cerrado formalmente; «Integrado» significa código fusionado en `main`, no aceptación. F06 sigue abierta; el acta formal está pendiente (doc 15). Bloque en curso: ninguno; 06.13 pendiente de decisiones del propietario (doc 30).
Cada bloque requiere cambio real, prueba negativa/regresión, evidencia CI, revisión y registro de pendientes. No marcar cerrado por documento solamente.
## Posteriores
F07 comercialización/licencias (propuesta de diseño del plan Pro: doc 32); F08 UX, accesibilidad y rendimiento con baseline medido; F09 plugins e integraciones con permisos; F10 RC estable 1.0.0, soporte y operaciones. No asignar fechas sin conocer recursos.
