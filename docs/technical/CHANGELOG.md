# Historial de cambios

**CELYN · documentación técnica v1.0 | 09-12-2026 (Tijuana)**

**Estado:** propuesta para revisión y aprobación; no acredita implementación nueva. Base: [v0.1.1](https://github.com/CelizD/Celyn/tree/v0.1.1), commit `72964751b96d12e116e1a40e5975bafc00c4f57faf2f7dbf84076e11010dc9a3`.

## v0.1.1 — 09-12-2026, referencia auditada
- Etiqueta `v0.1.1` = commit `72964751…`; versión derivada de la etiqueta, no de `package.json` (`0.0.1`).
- Cambio de marca a Celyn.
- Web estática, documentación Cloudflare Pages y cabeceras.
- Licencias comerciales firmadas Ed25519, clave pública pendiente de configurar.
- Acceso móvil con token.
- Endurecimiento de rutas estáticas y origen del visor.
- CI e instaladores verdes según GitHub Actions.
## v0.1.0
- Instaladores, mejoras de escritorio y permisos de publicación (tag 61cc02d).
## Próxima versión propuesta (sin publicar)
- F06.07 (candidato): auditoría encadenada con rotación y permisos 0600; escrituras atómicas de ajustes y datos; backups con manifiesto SHA-256 verificado antes de restaurar.
- F06.08 (candidato): trabajo de CI `supply-chain` con puerta SCA (npm audit con excepciones caducables), escáner de secretos, SAST con reglas locales de Semgrep y SBOM CycloneDX.
- Revisión general de fiabilidad (candidato): datos que se podían perder al guardar a la vez o con archivos dañados, git con rutas con acentos, editor (Ctrl+S con varios abiertos, cambios sin guardar, BOM y binarios), cambio de layout, reconexión de terminales, Vim/Emacs que impedía abrir la app y macros en el escritorio; pruebas de regresión en `robustez.test.ts` y en la suite E2E.
- Pendientes de la revisión general (candidato): los cambios sin guardar del editor sobreviven a recargar o cerrar (borrador local, 30 días); los layouts cuyos nombres solo difieren en acentos o espacios ya no comparten archivo (los anteriores se siguen abriendo); las búsquedas con expresiones muy costosas se cortan a los 3 s por archivo sin bloquear el daemon; la sesión de GitLab se renueva sola.
- Estado de cada agente en la barra lateral, en español y con el mismo texto en su panel y en el celular; el título del panel ya no incluye el estado.
- Voz con agentes: se dicta la tarea a un agente nuevo o en marcha y se lee su resumen; no se escribe a un agente que muestra una pregunta de permiso.
- Voz: una barra con ondas y texto sustituye al robot (sin accesorios, bostezo ni cambio de lado); dictado con el reconocimiento del navegador, previo permiso.
- Interfaz: barra lateral fija que se pliega, inicio con tarjetas, controles del lienzo, iconos en paneles y paleta, y nueva paleta de color por defecto (la anterior sigue como `calido`).
- F07 (alfa): control desde el celular a través de un servidor puente propio (`packages/relay`), con cifrado entre los dos aparatos, aprobación local y retirada de acceso; doc 33. Apagado por defecto y sin servidor publicado.
- F07 (propuesta): diseño del plan Pro con acceso remoto desde el celular (doc 32); no implementa nada ni autoriza cobrar.
- F06.08/09 (complemento): acciones de terceros fijadas por hash de commit y regla R6 en `ci-policy` que lo exige.
- F06.07 (complemento): cierre ordenado del daemon; en SIGTERM/SIGINT registra `daemon.stop`, cierra conexiones y terminales y vacía la cola de auditoría (doc 24). No aplica en Windows con Electron.
- F06.11 (complemento): E2E con la marca nueva: daemon y escritorio arrancan solo con variables `CELYN_*` (sin ninguna `KERN_*`) y `CELYN_*` prevalece sobre `KERN_*` (doc 28).
- Corrección: guardar un archivo desde el editor (`PUT /api/file`) ya no lo deja truncado mientras se escribe: temporal en la misma carpeta + renombrado, conservando modo y enlaces simbólicos (antes un lector, herramienta o corte veía el archivo vacío). Causa de una prueba E2E inestable.
- Corrección: lanzar un agente ya no puede tumbar el daemon: la grabación de replay creaba su carpeta sin esperar y un error del flujo sin manejador terminaba el proceso (visto en macOS en CI como ventana cerrada sola); igual protección para el historial de terminales.
- Pruebas: el E2E de formateo al guardar espera a `kern:saved`; el E2E de diálogos de escritorio incluye una traza del proceso principal si la ventana se cierra sola.
- Dependencias: evaluada y descartada la bajada de electron-builder (empeora a 16 vulnerabilidades) y los `overrides` de glob/minimatch; sin cambios de código; razones en el doc 25.
- Publicación: las etiquetas con guion (candidatas) se publican como prerelease para que no las reciban las instalaciones existentes.
- Actualizaciones: ya no se descarga ni instala nada sin confirmación; no se ofrecen versiones iguales/anteriores/prelanzamientos; las compilaciones locales no se actualizan solas (doc 27).
- F06.08 (candidato, complemento): triaje de innerHTML; `esc` único con comillas, `num`, `openExternal` (solo http/https) y trinquete en CI (doc 31).
- F06 informe de estado (doc 30): matriz de los 13 gates, riesgos residuales y decisiones del propietario; no es acta.
- F06.12 (candidato): comprobación automática de guías (enlaces, CLI, variables, etiquetas) y corrección de contradicciones (acceso móvil, Deshacer reemplazo, publicación, versión web).
- F06.11 (candidato): alias `CELYN_*`/`KERN_*` sin migración, `celyn` como alias del CLI, enlaces y versión de la web corregidos.
- F06.10 (candidato): manifiesto SHA256SUMS verificado, atestación de procedencia en la publicación, `build` sin escritura, destino de actualizaciones corregido a Celyn. Sin firma de código (pendiente de certificados).
- F06.09 (candidato): la publicación (`release.yml`) depende del CI completo, permisos mínimos por trabajo y guarda automática contra tolerancia a fallos.
- Seguridad, revocación, Electron, CI bloqueante, persistencia y migración de marca.
Notas reconstruidas de commits; no constituyen inventario completo de releases históricas.
