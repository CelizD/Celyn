# Registro de decisiones arquitectónicas

**CELYN · documentación técnica v1.0 | 09-12-2026 (Tijuana)**

**Estado:** ADR-001 a ADR-018 aprobadas (ver Aprobación); no acredita implementación nueva. Base: [v0.1.1](https://github.com/CelizD/Celyn/tree/v0.1.1), commit `72964751b96d12e116e1a40e5975bafc00c4f57faf2f7dbf84076e11010dc9a3`.

**Aprobación:** ADR-001 a ADR-018 aprobadas expresamente por CelizD el 9 de diciembre de 2026 (Tijuana). Aprobación de diseño; no acredita implementación ni cierre de F06.
| ADR | Decisión propuesta | Alternativa/riesgo |
|---|---|---|
| 001 | Conservar arquitectura Vite/Node/Electron | Reescritura React aumenta regresiones |
| 002 | Mantener local-first | SaaS requiere aislamiento y operación nueva |
| 003 | main protegida, PR; develop opcional | Rama temporal dificulta releases |
| 004 | Fail-closed en bind externo | Advertencia no evita exposición |
| 005 | TLS/túnel y sesiones temporales | HTTP permite interceptación |
| 006 | Identidad daemon autenticada | Reusar puerto sin identidad expone IPC |
| 007 | Electron sandbox y navegación restringida | WebView abierto amplía superficie |
| 008 | Revocación activa de WS | Borrar token solo afecta nuevas conexiones |
| 009 | Cifrado obligatorio para secretos persistidos | Fallback plano facilita robo |
| 010 | Esquemas y límites por capacidad | Parseo libre aumenta errores |
| 011 | Escrituras atómicas y backups con integridad | JSON simple puede corromperse |
| 012 | Auditoría rotada y redacción | Log ilimitado y mutable |
| 013 | CI obligatorio en tres OS | continue-on-error oculta regresiones |
| 014 | SBOM, SCA, SAST y secretos | Riesgo de supply chain |
| 015 | Firma/notarización antes de estable | Coste externo; beta no firmada |
| 016 | Alias KERN y migración reversible | Renombrado directo rompe datos |
| 017 | Ed25519 offline, clave privada externa | Revocación limitada sin servidor |
| 018 | F07 pagos después de F06 | Cobros antes de seguridad incrementan riesgo |
## Plantilla ADR
ID; fecha; estado propuesta/aprobada/rechazada/sustituida; contexto; opciones; decisión; consecuencias; pruebas; responsable; enlace a PR. Registrar aprobación expresa y evidencia; no modificar registro histórico sin nueva decisión.
