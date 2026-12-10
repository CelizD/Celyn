# Hoja de ruta y entregables

**CELYN · documentación técnica v1.0 | 09-12-2026 (Tijuana)**

**Estado:** propuesta para revisión y aprobación; no acredita implementación nueva. Base: [v0.1.1](https://github.com/CelizD/Celyn/tree/v0.1.1), commit `72964751b96d12e116e1a40e5975bafc00c4f57faf2f7dbf84076e11010dc9a3`.

## F06 — seguridad y estabilización
| Bloque | Entregable | Dependencia | Gate |
|---|---|---|---|
| 06.01 | Ramas, versión, reglas, PR | aprobación ADR | AT-01 |
| 06.02 | Autenticación, TLS, sesiones | 06.01 | AT-02 |
| 06.03 | Electron, WebView, IPC | 06.02 | AT-03 |
| 06.04 | Visor y revocación | 06.02 | AT-04 |
| 06.05 | Vault y migración | 06.01 | AT-05 |
| 06.06 | Esquemas y límites | 06.02 | AT-06 |
| 06.07 | Auditoría y persistencia | 06.05/06 | AT-07 |
| 06.08 | SCA/SAST/SBOM | 06.01 | AT-08 |
| 06.09 | CI obligatorio multiplataforma | 06.03/08 | AT-09 |
| 06.10 | Firma y actualizaciones | 06.09 | AT-10 |
| 06.11 | Marca compatible | 06.07 | AT-11 |
| 06.12 | Guías actualizadas | 06.02–11 | AT-12 |
| 06.13 | Validación integral y cierre | todos | AT-13 |
Cada bloque requiere cambio real, prueba negativa/regresión, evidencia CI, revisión y registro de pendientes. No marcar cerrado por documento solamente.
## Posteriores
F07 comercialización/licencias; F08 UX, accesibilidad y rendimiento con baseline medido; F09 plugins e integraciones con permisos; F10 RC estable 1.0.0, soporte y operaciones. No asignar fechas sin conocer recursos.
