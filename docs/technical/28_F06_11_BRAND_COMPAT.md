# F06.11 — Marca compatible (AT-11)

**Estado:** candidato, pendiente de CI y revisión. **No se declara cierre de AT-11**: falta la prueba de actualización real v0.1.1 → candidata sobre un instalador. Cubre BRAND-001 y ADR-016 (alias KERN y migración reversible).

## Decisión de diseño
Renombrar directamente rompería datos (ADR-016). Se aplica **alias sin migración**: nada se mueve ni se reescribe, de modo que volver a una versión anterior no pierde datos.

## Cambios
1. **Variables de entorno** (`packages/daemon/src/env.ts`, CLI y escritorio): toda `KERN_*` acepta también `CELYN_*`; `CELYN_` tiene prioridad. El escritorio y el CLI pasan ambas variantes al daemon que lanzan, para que una variable `CELYN_PORT` del usuario no contradiga a la que fija la aplicación. Las credenciales (`TOKEN`, `VAULT_KEY`, `DESKTOP_PROOF`) se borran en ambas variantes antes de lanzar terminales.
2. **Directorio de datos** (`resolveHome`): `CELYN_HOME` > `KERN_HOME` > `~/.kern` si existe > `~/.celyn` si existe > `~/.kern`. Una instalación v0.1.1 sigue usando los mismos layouts, secretos, licencia y auditoría. Las instalaciones nuevas conservan `~/.kern` hasta que el propietario decida cambiarlo.
3. **CLI**: `celyn` es un alias de `kern` (mismo archivo, sin duplicar código).
4. **Licencia**: las claves ya emitidas empiezan por `KERN-` y siguen siendo válidas; el formato no cambia.
5. **Enlaces antiguos** (BRAND-001): `site/*` y `README.md` apuntaban a `CelizD/Kern` (redirige, pero es el nombre antiguo) y la web mostraba v0.1.0; ahora `CelizD/Celyn` y v0.1.1.
6. **Se conserva a propósito:** canales IPC `kern:*` (contrato interno, doc 05), `executableName: kern` del instalador, nombre de paquetes `@kern/*`, rama `kern/<id>` de los agentes y el `user-agent` `kern` de las integraciones.

## Verificación local
- `brand.test.ts` (3 pruebas): prioridad y borrado de variables; resolución del directorio en las 5 situaciones; **AT-11 parcial:** un home v0.1.1 con layout y licencia `KERN-` se lee igual con `KERN_HOME` y con `CELYN_HOME`, y el directorio queda idéntico (no se migra ni se reescribe).
- Daemon: 95 pruebas + typecheck; E2E completo 72/72 (1 omitida); `test:scripts` incluye la comprobación de enlaces antiguos.

## Pendiente / límites
- **Actualización real v0.1.1 → candidata** con instalador (Windows/macOS/Linux): no ejecutada. Es la evidencia que falta para AT-11.
- Los E2E generales siguen usando `KERN_*`, pero hay pruebas de extremo a extremo solo con `CELYN_*`: daemon real (home, puerto, token, límites, sin ninguna `KERN_*`), prioridad `CELYN_*` > `KERN_*` y la app de escritorio. Aún no se prueba el instalador empaquetado con `CELYN_*`.
- No hay migración a `~/.celyn` ni renombrado de `executableName`/paquetes: decisión del propietario, y cualquier cambio exigirá migración reversible con copia previa.
- Variables nuevas `CELYN_` en `limits.ts` se derivan quitando `KERN_`; si se añade una variable con otro nombre histórico habrá que registrarla.
