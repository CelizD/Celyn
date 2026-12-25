# Informe de estado de F06 (insumo para el acta, doc 15)

**CELYN · 12-12-2026.** Estado: **informe, no acta.** No declara cierre de ningún gate ni de F06. Base de código: `main` en `3ccbf12` (tras PR #20). Fuentes: historial de `main`, PR #1–#20, docs 16–29, ejecuciones de CI citadas. «Integrado» = fusionado en `main` con CI verde; **no** equivale a aceptación del gate (doc 09).

## 1. Resumen
- 20 PR fusionados (#1–#20); bloques 06.01–06.12 con código o documentación en `main`; 06.13 sin iniciar.
- **Gates AT cerrados formalmente: 0 de 13.** Cada fila de §2 indica qué evidencia existe y qué impide cerrarla.
- Estado de dependencias hoy (verificado en este informe): `npm audit` raíz 0 vulnerabilidades; escritorio 11 moderadas (cadena `glob`/`minimatch` de electron-builder), 0 altas/críticas.
- Pruebas locales hoy: daemon 95 pasan / 3 omitidas; E2E 72 pasan / 1 omitida (última ejecución completa, PR #19); `test:scripts` 34.
- CI de `main` (`3ccbf12`): ejecución de `push` terminada en verde ([run 48994529543](https://github.com/CelizD/Celyn/actions/runs/48994529543)); la última confirmada en verde es la del PR #20 ([run 48994007966](https://github.com/CelizD/Celyn/actions/runs/48994007966)): Linux, Windows, macOS y supply-chain.

## 2. Matriz de gates
Leyenda de evidencia: **CI** = pruebas automáticas en las tres plataformas; **Manual** = requiere persona, cuenta o máquina real.

| Gate | Bloque | Integrado en | Evidencia existente | Falta para cerrar | Responsable |
|---|---|---|---|---|---|
| AT-01 | 06.01 | PR #1, #2 | Metadata y plantilla de PR; versión desde etiqueta (docs 16, `release.yml`) | Protección de `main` con comprobaciones requeridas; la rama por defecto del repositorio es `claude/kind-clarke-h4j1xf`, no `main`; la API no permite leer la protección con el token de esta sesión (403) | Propietario |
| AT-02 | 06.02 | PR #3, #4 | Pruebas de token, cookie, origen, TLS e invitaciones en CI/E2E (docs 17–19) | Pendientes del propio doc 17: política de origen y rotación explícita; compatibilidad HTTP LAN conservada | Propietario + técnico |
| AT-03 | 06.03 | PR #5 | IPC validado, E2E de escritorio en 3 SO (doc 20) | Registro formal del cierre; revisión | Revisor |
| AT-04 | 06.04 | PR #6 | Revocación activa cierra WS (doc 21) | Registro formal del cierre | Revisor |
| AT-05 | 06.05 | PR #7 | Vault y migración desde texto plano (doc 22) | Validación manual por SO del llavero real (DPAPI, Llavero, Secret Service) | Manual por SO |
| AT-06 | 06.06 | PR #8 | JSON excesivo/inválido, WS masivo, compuerta de RSS (doc 23) | Registro formal; 11 moderadas en escritorio | Revisor |
| AT-07 | 06.07 | PR #13, #15 | Auditoría encadenada, escrituras atómicas, backups verificados; 6 pruebas AT-07 + E2E (doc 24) | `fsync` y permisos en Windows validados a mano; throughput de auditoría bajo ráfagas sin medir; cierre ordenado del daemon (SIGTERM) implementado y probado en Linux (no en Windows, donde Electron lo termina de golpe); E2E con ENOTEMPTY corregido con causa raíz no demostrada | Manual Windows + técnico |
| AT-08 | 06.08 | PR #16 | SCA fail-closed, escaneo de secretos, SAST local (8 reglas autoverificadas), SBOM, en CI (doc 25) | Triaje de `innerHTML` hecho por IA (doc 31) pendiente de revisión humana; sin CodeQL; SBOM no ligado al instalador; secretos solo del árbol actual | Técnico |
| AT-09 | 06.09 | PR #17 | Publicación depende del CI, permisos mínimos, guarda automática con mutaciones (doc 26) | **Evidencia de fallo deliberado** (rama desechable con CI rojo en los 3 SO) y **ejecución manual de `release.yml` con CI roto**; la llamada al flujo reutilizable no se ha ejecutado en un runner | Requiere aprobación del propietario |
| AT-10 | 06.10 | PR #18 | Manifiesto SHA256SUMS verificado (válido aceptado, alterado rechazado), atestación SLSA configurada, `build` sin escritura, destino de updates corregido (doc 27) | **Firma de código** (certificado Windows, Apple Developer ID + notarización); primera ejecución real de `publish`/`attest`; decisión sobre `autoDownload`/`autoInstallOnAppQuit` en builds sin firmar | Propietario |
| AT-11 | 06.11 | PR #19 | Alias `CELYN_`/`KERN_` sin migración; home v0.1.1 leído sin modificarlo (doc 28) | Actualización real v0.1.1 → candidata con instalador; E2E con `CELYN_*` | Manual por SO |
| AT-12 | 06.12 | PR #20 | `docs-check` en CI + contradicciones corregidas (doc 29) | Recorrer la guía con el instalador empaquetado; enlaces externos; capturas desactualizadas posibles | Manual por SO |
| AT-13 | 06.13 | — | — | Suite completa + smoke en máquinas limpias, matriz firmada y acta | Propietario |

## 3. Riesgos residuales abiertos (consolidado)
**Seguridad**
1. Instaladores **sin firma**; Windows (SmartScreen) y macOS (Gatekeeper) avisarán; macOS sin firma no autoactualiza. Doc 07: mantener «beta sin firmar» y no aprobar producción.
2. ~~Auto-descarga/instalación~~ ya requieren consentimiento (doc 27); `electron-updater` sigue validando solo el `sha512` de la misma release de GitHub (quien edite la release puede servir otro binario) hasta que haya firma.
3. `innerHTML` dinámico: triado (doc 31; 4 clases de hallazgos corregidas, trinquete en CI) pero sin revisión humana independiente; no se afirma ausencia de XSS.
4. La cadena de auditoría no resiste a quien reescriba todo `audit.log`; el `manifest.json` de backups no resiste a quien escriba en su directorio.
5. 11 vulnerabilidades moderadas en dependencias del escritorio (solo de empaquetado; producción 0). Evaluado: bajar a 24.13.3 empeora (16, con 7 altas y 1 crítica) y los `overrides` a glob 15/minimatch 11 introducen una alta nueva; no se cambia nada (doc 25).
6. Acciones de terceros ya fijadas por hash de commit (guardado por `ci-policy`); Semgrep sin verificación de hash.

**Gobierno y procesos**
7. `main` sin protección verificable y no es la rama por defecto: nada impide fusionar con CI rojo salvo la disciplina actual. Las comprobaciones `check`, `portable` y `supply-chain` no están marcadas como requeridas.
8. Todos los PR de esta fase fueron escritos y fusionados por la misma sesión de IA bajo instrucción del propietario; no hay revisor humano independiente registrado. El doc 15 deja «Responsable técnico» y «Revisores» como pendiente.

**Fiabilidad**
9. Causa raíz del ENOTEMPTY (PR #15) probable pero no demostrada.
10. Cobertura E2E de navegador solo en Linux; Windows y macOS ejecutan unitarias, compilación y prueba de escritorio.
11. Ejecución del flujo `release.yml` completo nunca realizada con las piezas nuevas (`download-artifact@v8`, `attest@v4`, adjuntado).

## 4. Qué requiere decisión o acción del propietario
| # | Decisión / acción | Desbloquea |
|---|---|---|
| 1 | Proteger `main` (PR obligatorio, comprobaciones requeridas) y fijarla como rama por defecto | AT-01, y que AT-08/AT-09 bloqueen fusiones |
| 2 | Obtener certificado de firma de Windows y Apple Developer ID; cargar secretos de CI | AT-10 |
| 3 | ~~Decidir la auto-descarga/instalación~~ resuelto: con consentimiento (doc 27) | — |
| 4 | Aprobar la **ejecución de evidencia de AT-09** (rama desechable con fallo deliberado + `workflow_dispatch` de `release.yml`) | AT-09 |
| 5 | Aprobar una **release candidata con tag** para probar `publish`, la atestación y `gh attestation verify` | AT-10, AT-11 |
| 6 | Designar responsable técnico y al menos un revisor humano independiente | Acta (doc 15) |
| 7 | Probar en máquinas reales (Windows, macOS, Linux): instalador, actualización desde v0.1.1, guía de 5 minutos, llavero, `fsync` | AT-05, AT-07, AT-11, AT-12, AT-13 |
| 8 | Revisión humana independiente de `security/innerhtml-reviewed.json` (triaje técnico ya hecho, doc 31) | AT-08 |

## 5. Trabajo que puede hacerse sin el propietario
- Medición de throughput de auditoría bajo ráfagas y cierre ordenado en Windows (requiere IPC desde Electron).
- Probar la ruta `CELYN_*` en E2E.
- Revisar electron-builder cuando publique una versión con `glob`/`minimatch` corregidos (la evaluación de bajarlo ya se hizo: descartada, doc 25).

## 6. Condición para el acta
Según doc 15, el cierre exige: matriz AT con resultados, commit candidato, PR, URL de ejecuciones, hashes, SBOM, riesgos residuales y decisión explícita; sin críticos/altos abiertos salvo excepción válida. Hoy faltan, como mínimo, los puntos 1–7 de §4. **Este informe no sustituye esa decisión y no atribuye firma ni aprobación a nadie.**

## Pruebas inestables observadas (PR #28)
- **Linux, «formateo al guardar» (causa hallada y corregida):** `PUT /api/file` escribía con `fs.writeFile` (trunca y luego escribe); el editor muestra el texto formateado antes de terminar de guardarlo y la prueba leía el disco en ese instante, viendo el archivo vacío. Se reprodujo con un lector concurrente (0 bytes visibles) y se corrigió con escritura atómica (`atomicUserWrite`) y esperando a `kern:saved` en la prueba. **Límite en Windows:** si otro programa tiene el archivo abierto el renombrado falla; tras 5 reintentos se escribe directamente (como antes), así que ahí la garantía no es total y la prueba del lector concurrente solo se ejecuta fuera de Windows. Era además un defecto real: cualquier lector (herramienta, vigilante de archivos) podía ver el archivo vacío a mitad de guardado.
- **macOS, «diálogos propios» (causa hallada gracias a la traza añadida en este PR, corregida):** al lanzar un agente el daemon creaba la carpeta `replays` sin esperar y abría el archivo de grabación enseguida; si la carpeta aún no existía, el `ENOENT` del flujo no tenía manejador, tumbaba el daemon entero y `main.cjs` destruía la ventana (`[kern] daemon terminó 1`). Es un defecto real: lanzar un agente podía matar el daemon con un home nuevo. Corregido con `openReplay` (carpeta creada antes, error del flujo solo pierde la grabación) y manejadores de error en el historial de terminales. Se mantiene la traza en la prueba.
