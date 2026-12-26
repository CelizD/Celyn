# Celyn

> **¿Primera vez?** Lee la [guía de inicio con capturas](docs/guia.md).

Lienzo infinito de trabajo: terminales reales (node-pty), editores (Monaco), notas, con sesiones persistentes.

```bash
npm install
npm run dev   # daemon :7777 + app http://localhost:5173
```

- `Ctrl/Cmd+K`: command palette (crear paneles, layouts, buscar, ir a panel)
- Arrastra el fondo para mover; `Ctrl`+rueda para zoom
- Las PTY viven en el daemon: recargar la página re-adjunta las terminales con su historial
- Layouts en `~/.kern/layouts` (`CELYN_HOME` o `KERN_HOME` para cambiarlo; los dos prefijos son equivalentes en todas las variables y `CELYN_` gana si ambos existen. El comando `celyn` es un alias de `kern`)

## Empezar
| Quiero… | Comando |
|---|---|
| Probarlo en el navegador | `npm install` y `npm run dev` → http://localhost:5173 |
| Usar la app de escritorio | `npm run desktop` |
| Generar el instalador de Windows | `npm run dist` (o GitHub → Actions → Instalador) |
| Servirlo a otros dispositivos | `kern serve` (¡con token!) |
| Comprobar que todo funciona | `npm run check` y `npm run e2e` |

Atajo principal: **`Ctrl+K`** (paleta de comandos). Los datos viven en `~/.kern`.

## Estado del proyecto
Hecho: las 5 fases de la hoja de ruta (lienzo, terminales persistentes, editor, notas, zonas, minimapa, git, agentes con worktrees y diff por bloques, replay, macros, snapshots, HTTP/SQL/Docker, navegador, hooks, CLI, plugins, colaboración en vivo, auditoría), app de escritorio, instalador, CI, GitHub, Linear y Slack/Discord.

No hecho (a propósito): firma del instalador y nube/cuentas (requieren servicios de pago), Notion, GitLab, actualizaciones automáticas, versiones para Mac/Linux probadas por un usuario.

## Fase 2
- **Zonas** (`Ctrl+Shift+Z`): rectángulos con nombre; los paneles dentro se mueven y se colapsan con la zona. Doble clic en el título para renombrar.
- **Panel git** (`Ctrl+Shift+G`): status, diff coloreado y últimos commits; escribe la ruta del repo.
- **Minimapa** (`Ctrl+Shift+M`): clic para saltar.
- **Modo focus** (`Ctrl+Shift+F`, `Esc` para salir).
- **Atajos configurables**: paleta → "Configurar atajos…" (JSON, se guarda en localStorage).

## Fase 3 — Agentes
Paleta (`Ctrl+K`):
- **Lanzar agente…** / **varios en paralelo**: pide repo, rol, agente (`claude`, `codex`, `aider` o comando propio con `$KERN_PROMPT`) y tarea. Cada agente corre en su propio `git worktree` (rama `kern/<id>`, en `~/.kern/worktrees`).
- El panel del agente muestra su estado (trabajando / esperando tu permiso / en pausa / terminado), que también se ve en la barra lateral, y alterna entre **Terminal** y **Diff**. En Diff apruebas (stage) o rechazas (revierte) cada bloque; **Commit** confirma lo aprobado; **Eliminar** borra el worktree.
- **Roles**: implementacion, tests, seguridad, documentacion, libre.
- **Memoria compartida**: `~/.kern/memory.md` (variable `$KERN_MEMORY`); se abre desde la paleta y se indica a cada agente en su prompt.
- **Contexto por panel**: "Enviar contexto del panel activo a: <agente>" escribe en su terminal el archivo/nota/terminal que estás mirando.
- Comando por defecto: `KERN_AGENT_CMD` (por defecto `claude "$KERN_PROMPT"`). El repo necesita al menos un commit.

## Fase 4 — Integraciones y automatización
Paneles nuevos (paleta): **cliente HTTP** (la petición sale desde el daemon, sin CORS), **cliente SQL** (SQLite, requiere Node ≥ 22.5), **Docker** (lista, logs, start/stop/restart y terminal `docker exec`; requiere `docker` en el PATH) y **navegador** (iframe; los sitios que bloquean iframes no cargan, el WebView real llega con Electron).

**Hooks** (`~/.kern/hooks.json`, paleta → "Editar hooks…"):
```json
[
  { "event": "agent.done",    "run": "npm test", "note": "{name} terminó" },
  { "event": "agent.waiting", "note": "{name} espera aprobación" }
]
```
`run` se ejecuta en el worktree del agente; `note` se añade a la memoria compartida y sale como aviso en pantalla. Placeholders: `{name}`, `{id}`, `{branch}`.

**Layouts como código** (YAML o JSON):
```yaml
panels:
  - { type: terminal, title: server, x: 0, y: 0 }
  - { type: http, title: api, x: 700, y: 0, props: { url: "http://localhost:3000" } }
```

**CLI** (con la UI abierta; desde la raíz usa `npx kern …`):
```bash
kern up
kern layout apply layout.yaml
kern layout debug
kern new terminal --cwd ~/mi-app
kern open --layout debug --project ~/mi-app
kern hooks                  # muestra la ruta del archivo de hooks
```

## Fase 5 — Escala
> **Aviso:** Celyn da una **shell completa** de la máquina. El modo local usa loopback. Todo bind externo exige token y TLS directo; no abrir el puerto a internet ni desactivar la validación de certificados.

- **Modo headless**: `kern serve` escucha por defecto en loopback. Para LAN, configura `KERN_TLS_CERT` (certificado PEM), `KERN_TLS_KEY` (clave privada PEM), `KERN_TLS_HOST` (nombre/IP de red que coincide con el certificado y resuelve al equipo) y un `KERN_TOKEN` aleatorio, luego `kern serve --host 0.0.0.0`. TLS 1.2+; el certificado debe ser confiable en todos los clientes. No almacenar claves en Git.
- **Controlar Celyn desde el celular, en cualquier lugar (alfa)**: `Ctrl+K` → «Conectar mi celular…». En el celular solo hace falta el navegador: se escanea un QR y se aprueba una vez en la computadora. Usa un servidor puente propio que reenvía mensajes cifrados entre los dos; no se abre ningún puerto y está apagado hasta que lo activas. Se instala con la [guía del puente](packages/relay/README.md); `KERN_RELAY_URL` fija su dirección. Quien tenga un celular aprobado puede ejecutar cualquier cosa en esta máquina.
- **Ver Celyn desde el móvil**: configura esos mismos parámetros antes de lanzar Electron. Activa el acceso móvil desde la paleta; se rechaza si falta TLS. El QR usa HTTPS e invitación de un solo uso (5 min), no el token maestro. Los clientes deben confiar en el certificado; no saltar advertencias. Desactivar vuelve a loopback y elimina la credencial LAN.
- **Administración headless remota**: usa Authorization: Bearer con el token de administración sobre HTTPS para emitir una invitación con POST /api/lan; no pongas el token maestro en URLs remotas. Las cookies tienen Secure, HttpOnly y SameSite=Strict.
- **Colaboración en vivo**: varios navegadores sobre el mismo layout ven al instante paneles creados, movidos, borrados y el texto de las notas (gana la última edición); las terminales se comparten de verdad (misma PTY). El HUD muestra con el número de conectados.
- **Auditoría**: `~/.kern/audit.log` (JSON por línea): conexiones, intentos fallidos de autenticación, creación/cierre de terminales, escrituras de la API (agentes, hunks, commits, layouts, archivos) y hooks ejecutados. `kern audit` o paleta → "Ver registro de auditoría".
- **Plugins**: módulos JS en `~/.kern/plugins/*.js` con `export default (kern) => { … }`. API: `registerAction(label, fn)`, `registerPanel(type, (props, ctx) => ({ el, dispose, searchText }))`, `newPanel`, `toast`. Ejemplo: `examples/plugins/clock.js`. Los plugins se ejecutan con todos los permisos de la página y no están aislados: están deshabilitados por defecto. Activa explícitamente `KERN_ENABLE_TRUSTED_PLUGINS=1` solo si revisaste y confías en todos los módulos instalados.

## App de escritorio (Electron)
```bash
npm install         # ligero: no incluye Electron
npm run desktop     # compila la interfaz, instala Electron la 1.ª vez y abre la ventana
```
- Arranca el daemon por su cuenta (usa el `node` del sistema; si ya hay uno en el puerto 7777, lo reutiliza) y lo cierra al salir.
- **Navegador real**: los paneles de navegador usan un `<webview>` con atrás/adelante, sesión persistente y botón de DevTools. Ya no hay límites de iframe.
- **Quick capture**: `Ctrl+Alt+Space` (cámbialo con `KERN_QUICK_KEY`) trae Celyn al frente y crea una nota lista para escribir, esté donde esté el foco.
- Una sola instancia: abrir Celyn otra vez enfoca la ventana existente.
- Requiere Node instalado. Aún no hay instalador empaquetado (`.exe`); es la versión de desarrollo.

## Pendientes cerrados
- **Cambiar de layout ya no mata las terminales**: solo cerrar un panel (×) termina su sesión. Al volver a un layout, las terminales se re-adjuntan con su historial.
- **Snapshots** (paleta): "Guardar snapshot del layout…" guarda una copia con nombre sin cambiar de layout; "Snapshot: <nombre>" la aplica (crea, mueve y quita paneles sin matar sesiones).
- **Replay de agentes**: cada agente graba su salida con tiempos en `~/.kern/replays/`. En su panel, botón **Replay**: barra para rebobinar a cualquier instante, play/pausa y velocidad 1×/4×/16×.
- **Macros** (paleta): "Macro: grabar…" → haz tus acciones de paleta (incluidas las respuestas a sus diálogos) → "Macro: detener". Se ejecutan con "Macro: ejecutar <nombre>". Se guardan en `~/.kern/macros.json`. Solo graban acciones de la paleta, no teclas ni clics sueltos.
- **Agentes en Windows**: usan PowerShell (`$KERN_PROMPT` se traduce a `$env:KERN_PROMPT`); ya no hace falta bash.
- `Ctrl+K` y los atajos `Ctrl+Shift+…` funcionan también con una terminal o el editor enfocados.

## Instalador
```bash
npm run dist            # genera el instalador de tu sistema en desktop/release/
npm run dist -- --dir   # solo la carpeta de la app, sin instalador (para probar)
```
- En Windows produce `Celyn-Setup-<versión>.exe` (NSIS). La app instalada **no necesita Node ni la carpeta del proyecto**: lleva la interfaz y el daemon dentro y lo ejecuta con el runtime de Electron.
- Sin instalar nada en tu máquina: en GitHub → pestaña **Actions → Instalador → Run workflow**; al terminar, descarga el artefacto `Celyn-Windows`. Al subir un tag `v*` también lo adjunta a la release.
- El instalador no está firmado: Windows SmartScreen mostrará un aviso ("Más información → Ejecutar de todas formas").
- Los datos (layouts, memoria, auditoría…) siguen en `~/.kern`.

## Integraciones
Desde la paleta (`Ctrl+K`):
- **Panel de GitHub**: PRs abiertos con indicador de CI (verde, rojo o ámbar; combina estados y GitHub Actions) e issues. Escribe `dueño/repo` o una carpeta con remoto de GitHub. Clic en una fila la abre. Se actualiza cada minuto. Token: "Configurar token de GitHub…", o la variable `GITHUB_TOKEN`, o tu sesión de `gh` si la tienes. Sin token funciona en repos públicos con límite bajo.
- **Panel de Linear**: tus issues abiertas asignadas. "Configurar clave de Linear…" (o `LINEAR_API_KEY`).
- **Slack / Discord**: "Configurar webhook de …" y "Probar notificación". Desde los hooks, añade `notify`:
  ```json
  [{ "event": "agent.done", "notify": "{name} terminó en {branch}" }]
  ```
- Los tokens se guardan cifrados con AES-256-GCM en `~/.kern/secrets.json` (permiso 600 en Linux/Mac) y **nunca se devuelven a la interfaz**; solo se puede sobrescribirlos o borrarlos. En Windows el archivo queda con los permisos de tu carpeta de usuario. Si falla el llavero, Celyn bloquea las escrituras y preserva el archivo original. En un entorno sin llavero puede inyectarse una clave externa de 32 bytes codificada en Base64 mediante un gestor de secretos (variable `KERN_VAULT_KEY`); conserva exactamente esa clave fuera de Celyn para recuperar los datos. No la guardes en el repositorio ni en scripts. Al escribir un token en el diálogo se ve en pantalla.
- Variables para GitHub Enterprise o pruebas: `KERN_GITHUB_API`, `KERN_LINEAR_API`.
- Sin hacer: Notion.

## Pruebas
- `npm run check` — tipos, tests del daemon y compilación.
- `npm run e2e:desktop` — abre la app de escritorio real (Electron) y comprueba daemon, terminal, captura rápida, editor y que el daemon se apaga al cerrar. En Linux sin pantalla: `xvfb-run -a npm run e2e:desktop`.
- `npm run e2e` — 50 pruebas con navegador real que cubren terminal y recarga, carga con salida masiva, accesibilidad, paleta, layouts, zonas, snapshots, agentes, git, paneles de desarrollo, depurador, HTTP, SQL, historial, secretos, compartir en solo lectura, seguridad y reconexión.
- `npm test` — pruebas unitarias del daemon (git, diagnósticos, depurador, seguridad, historial, secretos…). Usan una carpeta temporal: nunca tocan `~/.kern`.
- `npm run perf` — mide los fotogramas y la memoria con muchos paneles abiertos (`-- --panels=80 --terminals=40`).
- GitHub Actions ejecuta todo esto en cada push (`.github/workflows/ci.yml`).

## Pulido
- Icono propio (dos paneles con el "kern" entre ellos) para el instalador, la ventana y la pestaña del navegador.
- Pantalla de bienvenida con los atajos cuando el lienzo está vacío; desaparece al crear el primer panel.
- Al cargar un layout, el foco queda en el último panel (puedes teclear en la terminal sin hacer clic).

## Conectar tu cuenta de GitHub y GitLab
Paleta (`Ctrl+K`) → **Conectar cuentas (GitHub y GitLab)…**: un panel que muestra con qué usuario estás conectado en cada servicio (se comprueba contra su API), con botones para conectar, cambiar o desconectar el token.
- **GitHub**: token personal (github.com/settings/tokens). Si no hay token, usa la variable `GITHUB_TOKEN` o tu sesión de `gh`.
- **GitLab**: token de acceso personal con scope `read_api`. Sirve también para **instancias propias** (la app pide la dirección, p. ej. `https://git.empresa.com`). Variable alternativa: `GITLAB_TOKEN`.
- Paneles **GitHub** y **GitLab** (paleta): PRs/MRs abiertos con el estado de CI (verde, rojo o ámbar) e issues; escribe `dueño/repo`, `grupo/proyecto` o una carpeta cuyo remoto sea de ese servicio.
- Cada persona conecta su propia cuenta en su propio equipo; los tokens no se envían a ningún sitio salvo a GitHub/GitLab.
- No es un "Iniciar sesión con GitHub" (OAuth): eso exige registrar una aplicación y, para GitLab, un servidor de callback. Con tokens personales todo funciona sin cuentas ni servidores de pago.

## Archivos, estado del proyecto e historial

Tres paneles nuevos (barra lateral → Más herramientas, o `Ctrl+K`):

- **Árbol de archivos**: carpetas desplegables; doble clic en un archivo lo abre en un editor. Oculta `.git` y `node_modules`.
- **Estado del proyecto**: rama de git y cambios sin confirmar, más comprobaciones con indicador verde o rojo y duración. Detecta solas los scripts `test`, `lint`, `typecheck`, `check` y `build` de `package.json` (y pytest, cargo, go); también puedes añadir comandos propios. Cada comprobación tiene un límite de 2 minutos.
- **Historial de terminales**: todo lo que muestran las terminales se guarda con hora en `~/.kern/history`. Se puede buscar en todas las sesiones, exportar a `.txt` o `.json` y borrar (una sesión o todo).

> **Privacidad:** el historial guarda la salida tal cual, así que puede incluir datos sensibles que se impriman en pantalla. Se queda en tu equipo; bórralo con el botón de papelera cuando quieras.

## Enlaces, Markdown, SQL remoto, actualizaciones y Vim/Emacs

- **Enlaces visuales**: `Ctrl+K` → «enlazar» une el panel activo con otro mediante una línea punteada que los sigue al moverlos. Se guarda en el layout; doble clic sobre la línea la quita.
- **Notas en Markdown**: barra de formato (negrita, cursiva, título, listas, tareas, código, enlace), `Ctrl+I` cursiva y `Ctrl+Shift+P` para alternar la vista previa. Las casillas `- [ ]` se marcan desde la vista previa. El HTML se escapa siempre.
- **SQL**: además de archivos SQLite, el panel acepta URLs `postgres://usuario:clave@host:5432/base` y `mysql://…` (también MariaDB). Devuelve hasta 1000 filas, con 30 s de límite, y la contraseña se oculta en los errores. Pulsa Guardar para guardar la URL con un nombre (`@mi-base`): se guarda en `~/.kern/secrets.json` (permisos 600, solo escritura desde la interfaz) y la contraseña ya no queda en el layout. Las URL directas nuevas no se guardan en el layout; usa Guardar para persistir la referencia cifrada. Las URL antiguas se migran a alias al abrir el layout; si el vault está bloqueado, se conserva el archivo y se rechaza la apertura o sobrescritura.
- **Actualizaciones automáticas** (app instalada): Celyn comprueba GitHub Releases al arrancar y cada 6 h y, si hay una versión estable más nueva, **te pregunta** si quieres descargarla; después te pregunta si quieres reiniciar para instalarla. Nada se descarga ni se instala sin tu confirmación y cerrar Celyn no instala nada. No ofrece versiones iguales, anteriores ni prelanzamientos. Las compilaciones locales (las de `npm run dist` sin etiqueta, que se instalan como 0.0.1) no se actualizan solas, y `CELYN_NO_UPDATE=1` desactiva las comprobaciones. «Buscar actualizaciones de Celyn» en `Ctrl+K` lo fuerza. Para publicar una versión: `git tag vX.Y.Z && git push origin vX.Y.Z`; el workflow *Instalador* exige antes que el CI completo pase, construye los instaladores, genera `SHA256SUMS` y `release-manifest.json` (se comprueban con `node scripts/release-integrity.mjs verify <carpeta>`), emite una atestación de procedencia y lo sube todo a la release junto con los `.blockmap` y `latest*.yml`. La atestación acredita qué commit y workflow construyeron los archivos; no es firma de código. Sin certificado de firma, Windows mostrará el aviso de SmartScreen en la primera instalación.
- **Teclado del editor**: `Ctrl+K` → «Teclado del editor: Vim / Emacs / normal». Se recuerda y se aplica a todos los editores abiertos.

Pruebas con bases reales: `KERN_TEST_PG=postgres://… KERN_TEST_MYSQL=mysql://… npm test` (se omiten si no están definidas).

## Más herramientas del día a día

- **Plantillas**: `Ctrl+K` → «Plantilla: Proyecto web / Revisión de código / Backend y base de datos». Pide la carpeta del proyecto, crea un layout nuevo con los paneles colocados y arranca los comandos iniciales (por ejemplo `npm run dev`; solo la primera vez, nunca al reconectar). «Guardar el layout actual como plantilla…» crea las tuyas.
- **Exportar / importar layouts**: a un archivo `.json` con ids nuevos; no incluye agentes ni URLs de bases de datos con contraseña.
- **Terminal con pestañas y vista dividida**: botón **+** dentro del panel y **⫿ Dividir**. Cada pestaña es una sesión persistente.
- **Markdown en el editor**: al abrir un `.md` aparece **Vista previa** (mismo renderizado seguro que las notas).
- **Buscar y reemplazar en el proyecto**: panel con resultados agrupados por archivo; un clic abre el editor en la línea exacta. Filtro por archivos (`*.ts,*.md`), mayúsculas y regex. Reemplazar actúa solo en los archivos marcados ; **Deshacer** revierte el último reemplazo (y git sigue siendo la red de seguridad).
- **Panel de logs**: sigue un archivo (`tail -f`, detecta rotaciones) o un contenedor (`docker:nombre`), con filtro, solo errores y colores por nivel.
- **Tema automático**: `Ctrl+K` → «Tema automático»: seguir al sistema, o claro de día (7:00–19:00) y oscuro de noche.
- **Agentes encadenados**: con un agente activo, «Encadenar agentes: A → B» dibuja una flecha. Cuando A termina, su resultado (última salida y archivos cambiados) se escribe en el agente B y se envía. Queda en el registro de auditoría.
- **Compartir una terminal en solo lectura**: «Compartir terminal activa en solo lectura…» crea un enlace temporal (1 min–24 h) que muestra esa terminal en directo, sin poder escribir ni ver nada más; «Dejar de compartir» revoca todos los enlaces y desconecta inmediatamente a sus invitados. Los enlaces requieren un daemon autenticado y caducan al plazo o al cerrar la terminal; los datos ya vistos no pueden recuperarse. Para que otra persona llegue al enlace, Celyn debe ser accesible desde su red (TLS configurado, `KERN_HOST=0.0.0.0` y `KERN_TOKEN`). Quien tenga el enlace ve todo lo que muestre esa terminal: no lo compartas si hay secretos en pantalla.
- **Inicio de sesión con GitHub/GitLab sin pegar tokens**: en el panel de cuentas, «Iniciar sesión» muestra un código que escribes en la web del servicio (flujo de dispositivo). Es gratis, pero necesita registrar una vez tu propia app OAuth y pegar su *Client ID* (no hay secreto):
  - GitHub: *Settings → Developer settings → OAuth Apps → New*, activa **Enable Device Flow**.
  - GitLab: *Preferences → Applications*, scope `read_api`, y activa el *device authorization grant* (GitLab 17.9 o superior).

## Aspecto (tema claro y oscuro)
- **Tema claro y oscuro** de grises limpios con el naranja de Celyn. El aspecto anterior, en tonos crema, sigue en `Ctrl+K` → «Paleta de color: calido». Sigue el tema del sistema hasta que lo cambies (paleta → "Cambiar tema claro/oscuro", o en la barra lateral); la elección se recuerda.
- **Barra lateral** (`Ctrl+B` la pliega y la despliega): arriba, crear una terminal, lanzar un agente y buscar; **Más herramientas** reúne el resto por grupos; **Abierto ahora** lista los paneles (clic para ir, × para cerrar); **Espacios de trabajo** guarda y carga layouts y snapshots; abajo, tu celular y **Ajustes**. Plegada deja una tira de iconos y recuerda cómo la dejaste. En ventanas estrechas es un cajón. Reutiliza las acciones de la paleta.
- **Controles del lienzo** (abajo a la derecha): alejar, volver al 100 %, acercar, ver todos los paneles y mostrar u ocultar el minimapa.
- **Fondo del lienzo**: puntos (por defecto), liso, o motivos con figuras: **griego** (greca y columnas jónicas), **azteca** (rombos escalonados, piedra del sol, pirámides con sol y serpiente emplumada) y **maya** (números con puntos y barras). Paleta → «Fondo del lienzo: …» o la barra lateral → Ajustes (cambia en ciclo). El dibujo se mueve y se escala con el lienzo, sigue el tema claro u oscuro y se recuerda. Son dibujos estilizados hechos para Celyn, sin imágenes externas.
- **Fondos con imagen, estilo grabado**: paleta → «Fondo del lienzo: Rayos (grabado)» (abanico de rayos finos generado por Celyn, con grano) o «Fondo del lienzo: imagen propia (elegir archivo…)» para usar cualquier imagen tuya: grabados, ilustraciones, fotos. La imagen se reduce y se guarda **solo en este navegador** (IndexedDB), nunca se sube a ningún sitio. Efectos desde la paleta («Imagen de fondo, efecto: …»): **original**, **grabado** (grises con niveles automáticos), **duotono azul** y **punteado azul** (dos tintas, como un grabado impreso). «Imagen de fondo: más tenue / menos tenue» ajusta cuánto se atenúa para que se lea la interfaz.
- **Paneles translúcidos** (paleta → «Paneles translúcidos (alternar)»): los paneles, incluidas terminales y editores, dejan ver el fondo con un desenfoque suave. Conviene dejar la atenuación en 40–60 % para que el texto se lea bien. Celyn no incluye imágenes de terceros: para un grabado como los de museos, busca uno de dominio público (por ejemplo en Wikimedia Commons) y elígelo como imagen propia.
- **Bienvenida** con saludo según la hora, campo "Escribe un comando…" que abre la paleta y botones rápidos.
- Terminal y editor cambian de tema a la vez (paleta ANSI legible en ambos).
- Se imita el *estilo* general de aplicaciones de chat modernas; Celyn no usa nombres, logos ni marcas de terceros.

## Herramientas de desarrollo
Todo se crea desde la paleta (`Ctrl+K`) o la barra lateral.

- **Git completo** (panel *git*): preparar y descartar por archivo **o por fragmento**, mensaje y *commit* (con «enmendar»), cambio y creación de ramas, `stash`, `fetch`/`pull`/`push`, pestaña **Historial** con el grafo de commits, **Blame** por línea, resolución de **conflictos** (mía, suya o ya editado) y el diff en vista **unificada o lado a lado**. Doble clic en un archivo lo abre en el editor.
- **Problemas** (panel *problemas*): ejecuta `tsc`, ESLint, `cargo check`, `go vet` o Ruff según lo que encuentre en la carpeta y lista los errores y avisos por archivo; un clic abre el editor en esa línea. Entiende monorepos (`packages/*`). Con **en vivo** marcado, vuelve a analizar solo cada vez que guardas un archivo.
- **Tests** (panel *tests*): detecta Vitest, Jest, pytest, cargo o Go; muestra cada test con su resultado y tiempo, **repetir fallidos** (Vitest y Jest) y, opcionalmente, la **cobertura** si el proyecto tiene el reporte instalado.
- **Depurador de Node** (panel *depurador*): lanza un script `.js`/`.mjs`/`.cjs` con el inspector, pausa en la primera línea, **puntos de parada con un clic en el número de línea**, continuar, paso, entrar, salir, pila, variables locales y de cierre, evaluar expresiones y la salida del programa. No cubre TypeScript ni Python.
- **TODO y FIXME** (panel *TODO*): recoge `TODO`, `FIXME`, `HACK` y `XXX` del código, filtrables, con salto al archivo.
- **Dependencias** (panel *dependencias*): `npm audit` con gravedad, si es directa o indirecta y el arreglo disponible (necesita red).
- **Formatear al guardar**: al guardar con `Ctrl+S` se aplica Prettier si el proyecto lo tiene instalado (no instala nada). Se activa y desactiva desde la paleta.
- **Cliente HTTP**: peticiones guardadas, **entornos** con variables `{{base}}` (se guardan solo en el navegador) y **comparar** dos respuestas.
- **Logs con alertas**: escribe un texto o `/regex/` en «alerta» y las líneas que coincidan se resaltan, se cuentan y avisan.
- **Variables de entorno por terminal**: paleta → «Variables de entorno de la terminal activa (.env)…». Se cargan al crear la sesión.
- **Historial a Markdown**: el botón `.md` del panel Historial exporta la sesión lista para pegar en una incidencia (con los secretos ya tachados).
- **Visita guiada** la primera vez (paleta → «Ver la visita guiada» para repetirla) y **aviso de conexión** con reintentos si el daemon se cae.

- **Enlaces en la terminal**: `Ctrl`/`Cmd` + clic en una URL o en `ruta:línea:col` (también `ruta(línea,col)`, como escribe `tsc`) de la salida. Las rutas se resuelven desde la carpeta **actual** de la terminal (Linux y macOS; en Windows, la inicial) y se abren en el editor en esa línea. Solo se enlazan archivos que existen.
- **Revisión de PR y MR**: en los paneles de GitHub y GitLab, un clic en un PR abre su revisión: archivos cambiados con `+`/`−`, diff, comentarios en línea bajo su línea y la conversación. Clic en el número de línea para comentar ahí; botones para comentar, aprobar y (GitHub) pedir cambios. Todo lo que publica pide confirmación y usa tu cuenta conectada; GitLab solo permite aprobar desde aquí.

## Voran, la voz de Celyn
Voran es la barra de voz que está abajo. Te avisa de lo importante: lo dice en voz alta con las **voces del sistema** (`speechSynthesis`), lo escribe a la vez y las ondas se mueven mientras habla. Celyn prefiere las voces instaladas en tu equipo; algunas voces del navegador son de internet y envían el texto a su fabricante.

**Dictar.** Pulsa el micrófono (o `Ctrl+K` → «Dictar con la voz»), habla y se escribe. Puedes corregir el texto antes de pulsar **Insertar**: va al panel activo (terminal, editor o nota) y, si no hay ninguno, a una nota nueva. En la terminal nunca se ejecuta solo. Usa el reconocimiento de voz del navegador (Chrome, Edge o Safari): si puede hacerlo en tu equipo, lo hace ahí; si no, **el audio va al fabricante del navegador** y Celyn te pide permiso la primera vez. Celyn no recibe ni guarda el audio. La aplicación de escritorio no trae reconocimiento propio: el micrófono abre el campo y dictas con el sistema (`Windows + H`, o la tecla de dictado en Mac). Por sí sola la barra escribe lo que dices; para que algo responda, háblale a un agente.

**Hablar con un agente.** Barra lateral → «Hablar con un agente», o elígelo en el desplegable de la barra al dictar. Puedes lanzar uno nuevo (en tu último proyecto y con el último programa que usaste; `claude` si es el primero) o seguir con uno abierto. No se envía nada hasta que pulsas **Lanzar** o **Enviar**. Celyn le pide al agente que acabe con un resumen marcado con `CELYN_VOZ:` y te lo lee; si no lo escribe, te dice que terminó y cuántos archivos cambió. Si el agente está pidiendo permiso, Celyn te avisa y **no le envía lo que dictes**, porque podría aceptarlo sin querer: respóndele en su panel. La lectura funciona con Celyn abierto y el panel del agente en el espacio actual.
- **Qué avisa**: resultado de los tests y de la auditoría de dependencias, cambios en el número de errores del análisis (también en vivo), commits y operaciones de git hechas desde el panel, fin del programa depurado y pérdida o recuperación de la conexión con el daemon. Se presenta una sola vez, con tu primer clic o tecla (los navegadores no dejan hablar antes).
- **Estados**: reposo (parpadea y flota), hablando (la boca y las luces se mueven), contento (ojos sonrientes) y preocupado (ojos y luces en rojo). Con «reducir movimiento» en el sistema no se anima.
- **Controles**: el botón del altavoz silencia o activa la voz (en silencio sigue avisando por escrito, y también lo leen los lectores de pantalla). En la paleta, `Voran: …`: ocultar o mostrar, silenciar, probar la voz, elegir voz (las de español primero), más rápido o lento, más grave o aguda y volumen. Los ajustes se recuerdan.
- La calidad de la voz depende de las que tenga tu sistema. En Linux la app de escritorio necesita `speech-dispatcher` para tener voces.

**Avisos y color.** Si un comando de una terminal tarda (por defecto 30 s) Voran avisa al terminar y, mientras corre, las ondas laten; se cambia con `Voran: avisarme de comandos largos…`. El color de las ondas se cambia con `Voran: color …`.

**Resumen y tareas.** Al primer gesto tras abrir Celyn (como mucho cada 30 min) Voran cuenta cómo está tu último proyecto: commits sin subir, cambios, tareas y TODO (`Voran: desactivar el resumen al abrir` lo apaga). El panel **Tareas** guarda casillas por carpeta de proyecto en `~/.kern/tasks.json` y puede importar los TODO/FIXME del código.

**Pomodoro y tiempo.** El panel Pomodoro cuenta bloques de trabajo y descanso (se configuran), Voran avisa de cada cambio y el tiempo trabajado se apunta por proyecto y día en `~/.kern/time.json`; el panel muestra el informe de la última semana.

## Comparar

El panel **Comparar** muestra dos archivos lado a lado, o dos ramas/commits: lista los archivos que difieren y al elegir uno enseña los dos contenidos alineados con las líneas cambiadas resaltadas.

## Más aspecto: fondos, paletas y sonidos

- **Fondos nuevos:** nórdico (zigzag), japonés (olas seigaiha), celta (anillos), cyberpunk (circuitos) y *Aurora*, un fondo animado y suave que se queda quieto si el sistema pide reducir el movimiento.
- **Paletas de color:** `Paleta de color: …` (celyn, calido, océano, bosque, violeta, rosa, grafito) cambia acento y tonos, en claro y oscuro; el alto contraste manda sobre ellas. Todas se comprueban con axe (WCAG AA).
- **Sonidos opcionales:** apagados por defecto. `Sonidos: activar` hace que los avisos de Voran suenen (éxito, error, descanso); hay sonido de arranque opcional y volumen. Se sintetizan con WebAudio: no se incluye ni descarga ningún audio.

## Copias de seguridad e instaladores

- **Copia automática:** poco después de arrancar y cada 6 horas, el daemon guarda en `~/.kern/backups/` una copia de tus layouts, ajustes, macros, hooks, tareas y tiempo (solo si algo cambió; se conservan las 10 últimas, `KERN_BACKUP_KEEP` lo cambia). **Nunca** copia secretos, la clave maestra, el historial de terminales ni la auditoría. Desde la paleta: `Copia de seguridad: hacer una ahora` y `restaurar …` (antes guarda el estado actual).
- **Instaladores:** el workflow *Instalador* (manual o con una etiqueta `v*`) genera Windows (`.exe`), Linux (`.AppImage`) y macOS (`.dmg`). Sin firma de código (cuesta dinero), así que Windows y macOS mostrarán el aviso de «desarrollador no verificado».

## Portapapeles y fragmentos

Celyn recuerda lo que copias (los últimos 30, **solo en memoria**: se borran al cerrar) y la paleta los lista como `Portapapeles N: …`; al elegir uno se inserta en la terminal, editor o nota enfocados. `Portapapeles: guardar el último como fragmento…` y `Nuevo fragmento de código…` guardan fragmentos con nombre en el navegador (`Fragmento: nombre` los inserta). `Portapapeles: vaciar el historial` lo borra.

## Buscar y conectarse
- **Buscar en todo el proyecto desde la paleta**: abre `Ctrl+K` y escribe `/texto`. Busca en la carpeta del panel enfocado (o la de cualquier panel abierto) y `Intro` abre el archivo en esa línea.
- **Terminal SSH que se reconecta sola**: paleta → «Nueva terminal SSH (se reconecta sola)…», con `usuario@host` o `usuario@host:puerto`. Si la conexión se cae reintenta cada 3 s (con avisos de vida `ServerAliveInterval`); si sales con normalidad (`exit`) no vuelve a conectar. `Ctrl+C` cancela los reintentos. Usa el `ssh` del sistema y tus claves de siempre.

## Accesibilidad
- **Alto contraste** (paleta → «Alto contraste (alternar)» o barra lateral → Ajustes): se combina con el tema claro y el oscuro, con bordes marcados y texto de máximo contraste; el editor y la terminal lo siguen. Se activa solo si el sistema pide más contraste y se recuerda.
- Todo se maneja con teclado: `Ctrl+K` (paleta, con lista accesible), `Ctrl+B` (menú), `Alt`+flechas (saltar entre paneles), `Ctrl+/` (atajos). El árbol de archivos se recorre con flechas, `←`/`→` cierran y abren carpetas e `Intro` abre.
- Las pruebas automáticas revisan con axe-core (WCAG 2.1 A y AA) la bienvenida, el menú, la paleta y los 20 tipos de panel en los cuatro temas (claro, oscuro y ambos con alto contraste). No hay forma de probar aquí con un lector de pantalla real, así que conviene que lo pruebes con el tuyo.

## Depurador
- Panel **Depurador**: escribe la carpeta y el script y pulsa Depurar. Admite Node (`.js`, `.mjs`, `.cjs`), TypeScript (`.ts`, `.mts`, `.cts`) y Python (`.py`). Puntos de parada con clic en el número de línea, pila, variables, evaluar expresiones y pasos (continuar, sobre, entrar, salir).
- **TypeScript** se ejecuta con el soporte nativo de Node 22.7 o superior (con `enum` y `namespace` incluidos). Node reescribe esas partes, así que Celyn traduce las líneas con el source map y los puntos de parada y la pila muestran las líneas de tu `.ts`. Los imports relativos llevan la extensión (`./util.ts`). Con Node 22.6 solo funciona la sintaxis que se puede borrar sin más.
- **Python** usa el módulo `bdb` de la biblioteca estándar: no hay que instalar nada, solo tener `python3` (`python` en Windows; se puede cambiar con `KERN_PYTHON`). Se puede pausar un programa que corre y poner puntos de parada con el programa en marcha.

## Editor
- En archivos JS y TS, `F12` o `Ctrl`+clic sobre un símbolo importado abre su definición en otro panel de editor, en su línea. Celyn carga los archivos que se importan con rutas relativas (hasta 60 archivos y 600 KB) y los tipos (`.d.ts`) de los paquetes de `node_modules` que importas (`types`, `main` con su `.d.ts` o `@types/…`; hasta 25 paquetes). El código de los paquetes no se lee.

## Seguridad en red
- El daemon rechaza peticiones y WebSockets cuyo `Origin` no sea el propio sitio (una página web ajena no puede usar tu shell) y, sin token y en local, solo atiende al host `localhost`/`127.0.0.1`/`[::1]` (defensa contra *DNS rebinding*). Otros nombres de host se permiten con `KERN_ALLOWED_HOSTS=a.local,b.local`.
- Tras 10 intentos fallidos de token en un minuto, esa IP queda bloqueada 5 minutos (el propio equipo nunca se bloquea). Los bloqueos y rechazos quedan en `~/.kern/audit.log`.
- Todas las respuestas llevan `X-Content-Type-Options`, `X-Frame-Options: DENY` y `Referrer-Policy`, y las de `/api/*` no se guardan en caché. Una política de seguridad de contenido (CSP) limita de dónde puede cargar scripts, estilos y conexiones la interfaz.
- `Ctrl+/` muestra la lista de atajos de teclado.
- Los layouts guardan su versión y los antiguos o dañados se reparan al abrirlos.

## Licencia

Celyn se distribuye bajo la [PolyForm Noncommercial License 1.0.0](LICENSE). Puedes leer el código, probarlo, estudiarlo y usarlo para fines personales, educativos, de investigación y de organizaciones sin ánimo de lucro. **El uso comercial** (por ejemplo, dentro de una empresa, para clientes o revendiéndolo) **necesita una licencia comercial**: abre un [issue](https://github.com/CelizD/Celyn/issues) para pedirla. No es una licencia de código abierto en el sentido de la OSI.

### Claves de licencia comercial (para quien vende Celyn)

Las licencias comerciales son claves firmadas con Ed25519 que Celyn comprueba **sin internet ni servidor**. La clave **privada** con la que se firman nunca está en el repositorio; solo la **pública** va dentro de la app.

1. Una sola vez, en tu equipo: `npm run license -- init`. Guarda la clave privada en `~/.kern-license/private.pem` (**haz copia y no la subas a ningún sitio**; si la pierdes o la regeneras, las licencias vendidas dejan de valer) y escribe la pública en `packages/daemon/src/license-pubkey.ts`. Haz commit de ese archivo y publica una versión nueva.
2. Por cada cliente: `npm run license -- issue --name "Cliente SA" --days 365` (sin `--days` no vence). Imprime la clave `KERN-…` para enviársela.
3. Para comprobar una clave: `npm run license -- verify KERN-…`.
4. El cliente la pega en la paleta → `Licencia: activar con una clave…`. `Licencia: ver estado` muestra titular y vigencia; `Licencia: quitar la clave de este equipo` la borra.

Mientras no se haya hecho el paso 1, Celyn no pide ni acepta claves. Celyn **no bloquea** el uso sin clave (lo permite la licencia para uso no comercial); solo muestra un recordatorio discreto cada 14 días cuando hay licencias configuradas y no hay una vigente. Una clave se puede compartir: no hay forma fiable de impedirlo en una app que funciona sin conexión.

Las versiones publicadas antes del cambio de licencia (hasta el commit `28aece8` inclusive) se ofrecieron bajo MIT y esas copias conservan esa licencia.
