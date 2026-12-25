# F06.08 (complemento) — Triaje de `innerHTML` dinámico

**Estado:** candidato, pendiente de CI y revisión. Cierra el pendiente «90 avisos `innerHTML` sin triar» del doc 25. **No cierra AT-08** (sigue sin CodeQL, SBOM no ligado al instalador, secretos solo del árbol actual). Revisión hecha por IA bajo instrucción del propietario; **no hay revisor humano independiente**.

## Método
1. Se parte de los avisos de Semgrep (`celyn-innerhtml-dynamic`: 90 en total más 1 de `shell:true`).
2. `scripts/innerhtml-triage.mjs` analiza el AST (no regex) de la interfaz, el daemon y el escritorio y encuentra **96 asignaciones dinámicas** (`innerHTML`, `outerHTML`, `insertAdjacentHTML`). Para cada dato interpolado sigue ayudantes locales (`icon`, `withIcon`, `dot`, `row`, `btn`…), variables `const`, `.map(...)`, condicionales y `??`/`||`, y lo clasifica: constante, numérico, escapado (`esc`) o **no demostrado**.
3. Resultado inicial: 96 asignaciones, 66 con interpolaciones no demostradas. Tras las correcciones: 29 constantes, 41 escapadas, 1 numérica y **25 con interpolaciones que el analizador no puede seguir** (31 expresiones). Esas 31 se **revisaron a mano una por una** y están registradas con motivo en `security/innerhtml-reviewed.json`.
4. El CI (`node scripts/innerhtml-triage.mjs --check`, trabajo `supply-chain`) **falla si aparece una interpolación nueva** que el analizador no demuestra segura y no está registrada: es un trinquete, no una garantía de ausencia de XSS.

## Hallazgos reales corregidos
1. **Nueve paneles definían su propio `esc` sin escapar comillas** (`docker`, `history`, `search`, `files`, `agent`, `logs`, `http`, `status`, `sql`). En tres había uso dentro de atributos entre comillas: `history.ts` (id de sesión), `http.ts` (nombre de petición guardada y de entorno) y `sql.ts` (nombre guardado). Un nombre con `"` (p. ej. de un layout o colección importados) podía cerrar el atributo e inyectar un manejador de eventos, con acceso a la API local del daemon y, por tanto, a terminales. **Corrección:** una sola función `esc` en `packages/app/src/html.ts` que escapa `& < > " '`, usada por todos los paneles y por `markdown.ts`; una prueba falla si alguien vuelve a definir un `esc` propio.
2. **`window.open` con URLs de APIs externas sin validar esquema** (`lists.ts`, `review.ts`, `terminal.ts`): una API de GitHub/GitLab (incluida una instancia autoalojada configurada por el usuario) podía devolver `javascript:`. **Corrección:** `openExternal()`/`safeUrl()` solo admite `http(s)` y abre con `noopener,noreferrer`; la prueba prohíbe `window.open` con URL dinámica fuera de `html.ts`.
3. **Valores «numéricos» de APIs externas interpolados sin coerción** (líneas, números de PR, adiciones/borrados, códigos de salida, `ahead/behind`, milisegundos): ahora pasan por `num()` (finito o 0).
4. **Datos de texto sin escapar:** `me.role` y `me.branch` (panel de agentes), `data-s="${t.status}"` (tests), `placeholder`, etiqueta del botón de diálogos, URLs del QR (mostradas), clase y coordenadas del minimapa (tipo de panel procedente del layout).

## Pruebas (`scripts/html-safety.test.mjs`, 6)
`esc` en texto y atributos (comillas dobles y simples); `num`; `safeUrl` (rechaza `javascript:`, `data:`, `file:`, `vbscript:`, relativas); Markdown con 13 cargas hostiles (etiquetas, `on*=`, esquemas peligrosos, ruptura de atributos); guardas de código; y el trinquete (interpolación cruda nueva detectada, `esc()`/`num()`/literales aceptados, lista revisada al día).

## Verificación local
`tsc` de la interfaz, build, daemon 95 pruebas, E2E 72/72 (1 omitida), `test:scripts` 34 + 6, actionlint.

## Límites (qué NO se puede afirmar)
- **No se afirma ausencia de XSS.** El análisis es estático y por nombre de ayudante; no modela flujos entre módulos más allá de `icon`/`withIcon`/`dot` y `esc`/`num`. Las 31 interpolaciones revisadas a mano dependen del juicio de esta revisión.
- Semgrep seguirá reportando los mismos 90 avisos `innerHTML` (la regla marca toda asignación dinámica); no se baja su severidad ni se oculta.
- Markdown: `![](https://…)` carga imágenes remotas (rastreo de lectura/IP), no es XSS; no se cambió.
- No se revisaron `textContent`, `setAttribute`, `href` asignados por propiedades, ni el contenido de Monaco/xterm.
- La CSP de la página reduce el impacto, pero esta revisión no la evalúa.
- Pendiente de decisión: revisión humana independiente de `security/innerhtml-reviewed.json`.
