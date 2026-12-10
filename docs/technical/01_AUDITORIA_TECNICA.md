# Auditoría técnica y línea base

**CELYN · documentación técnica v1.0 | 09-12-2026 (Tijuana)**

**Estado:** propuesta para revisión y aprobación; no acredita implementación nueva. Base: [v0.1.1](https://github.com/CelizD/Celyn/tree/v0.1.1), commit `72964751b96d12e116e1a40e5975bafc00c4f57faf2f7dbf84076e11010dc9a3`.

## Dictamen
Beta funcional para uso local; no aprobada para exposición pública ni uso empresarial general. La auditoría fue de código y metadatos GitHub, no pentest ni reproducción completa de pruebas.
| Evidencia | Resultado |
|---|---|
| Repositorio original Kern | Redirige a CelizD/Celyn, público |
| Referencias Git | Rama claude/kind-clarke-h4j1xf; tags v0.1.0 y v0.1.1; sin main visible |
| Historial | 75 commits; 159 archivos versionados |
| PR | Búsqueda devolvió 0 |
| CI #54 y #53 | success |
| Instalador #19 | success, Windows/Linux/macOS |
| Pruebas | 24 archivos unitarios; E2E navegador y escritorio |
| Reproducción | npm ci offline falló ENOTCACHED; CVE actual no acreditado |
## Fases
| Fase | Evidencia | Estado |
|---|---|---|
| F01 | canvas.ts, panels/terminal.ts, editor.ts, layouts.ts, pty.ts | Código presente |
| F02 | zone.ts, minimap.ts, gitops.ts, palette.ts | Código presente |
| F03 | agents.ts, panels/agent.ts, history.ts | Código presente |
| F04 | tools.ts, sqlremote.ts, integrations.ts, bin/kern.mjs | Código presente |
| F05 | index.ts, security.ts, share.ts, plugins, audit | Código presente; riesgos |
No hay actas independientes de aceptación. La presencia de código no prueba cobertura total.
## Hallazgos trazables
| ID | Severidad | Evidencia | Bloque |
|---|---|---|---|
| SEC-001 | Crítica | index.ts: listen permite HOST externo sin TOKEN, solo advierte | 06.02 |
| SEC-002 | Alta | share.ts revokeShare elimina mapa; index.ts WS conectado hasta caducidad | 06.04 |
| SEC-003 | Alta | desktop/main.cjs sandbox false, ping sin identificación, apertura URL sin filtro explícito | 06.03 |
| SEC-004 | Alta | release.yml CSC_IDENTITY_AUTO_DISCOVERY false | 06.10 |
| SEC-005 | Alta | security.ts cookie 1 año sin Secure; token en URL HTTP | 06.02 |
| SEC-006 | Alta | vault.ts fallback sin cifrado | 06.05 |
| SEC-007 | Media | index.ts body acumula buffers sin límite | 06.06 |
| SEC-008 | Media | security.ts audit ignora errores de escritura | 06.07 |
| SEC-009 | No verificada | falta auditoría actualizada, SBOM y escaneos en CI | 06.08 |
| GOV-001 | Alta | CI portable y Electron toleran fallos | 06.09 |
| GOV-002 | Media | rama temporal predeterminada; sin protección acreditada | 06.01 |
| BRAND-001 | Media | desktop/package.json y site/config.js URL antigua; web v0.1.0 | 06.11 |
| COM-001 | Alta comercial | license-pubkey.ts vacío; site/config.js buy vacío | F07 |
## Limitaciones
Sin validación de activos instalados en equipos reales, firma, reglas de protección, prueba dinámica de explotación ni revisión legal. No confundir el verde del CI con seguridad certificada. No se modificó GitHub.
