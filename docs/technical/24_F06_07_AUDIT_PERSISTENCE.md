# F06.07 — Auditoría y persistencia (AT-07)

**Estado:** candidato, pendiente de CI y revisión; no se declara cierre de AT-07. Base: main tras PR #11.

## Cambios
- **Auditoría (`audit.ts`):** cada evento lleva `prev` y `h` (SHA-256 encadenado); `GET /api/audit` devuelve además `status` (fallos de escritura) e `integrity` (resultado de verificar la cadena). Archivo `audit.log` con permisos 0600, rotación por tamaño (`KERN_AUDIT_MAX_BYTES`, 5 MiB por defecto; `KERN_AUDIT_KEEP`, 5 archivos) que conserva la continuidad de la cadena, escrituras serializadas y `fsync`. Los fallos de escritura no tumban la petición pero se cuentan, se registran en stderr y son visibles en `status`. Los campos reservados (`t`, `event`, `ip`, `prev`, `h`) no pueden ser sobrescritos por el llamador. Lectura tolerante: una línea ilegible se informa como `audit.corrupt-line`.
- **Escritura atómica:** `settings.json`, `tasks.json`, `time.json`, cadenas de agentes, `macros.json` y `hooks.json` pasan a `atomicPrivateWrite` (temporal exclusivo en el mismo directorio, `fsync`, `rename`, 0600). Un `settings.json` corrupto se conserva como `settings.json.corrupt-<fecha>` antes de reescribirse.
- **Backups:** se preparan en un directorio temporal con `manifest.json` (SHA-256 por archivo) y se publican con `rename`; una interrupción no deja copias a medias. `restoreBackup` verifica manifiesto, huellas, archivos faltantes o no registrados y validez JSON **antes** de escribir nada, y restaura cada archivo de forma atómica. Las copias anteriores sin manifiesto se siguen aceptando y se devuelven con `legacy: true`.

## Pruebas AT-07 (`persistence.test.ts`)
Interrupción (`rename` falla) y disco lleno (`ENOSPC`) con original preservado y sin temporales; auditoría alterada, línea borrada y línea ilegible detectadas; rotación con 80 escrituras concurrentes y cadena válida; fallo de auditoría observable y recuperación; ajustes corruptos preservados; copia manipulada, incompleta o con manifiesto ilegible rechazada sin tocar datos; interrupción durante la copia sin residuos; copia heredada. Local: 92 unitarias aprobadas, 3 omitidas; typecheck sin errores; E2E 72 aprobadas, 1 omitida. CI de tres sistemas operativos: pendiente de observar tras las correcciones del primer intento (Windows: la comprobación de modo 0600 solo aplica en POSIX; Linux: ENOTEMPTY intermitente al cerrar el fixture de la prueba 22, que dura más de 8 s; el helper E2E desactiva ahora la copia automática de los 8 s con `KERN_NO_BACKUP`. La causa del ENOTEMPTY es la hipótesis más probable, no está demostrada: el fallo es intermitente y no se reprodujo de forma determinista).

## Límites y riesgos residuales
- La cadena detecta ediciones y borrados parciales, pero quien pueda reescribir todo `audit.log` puede rehacer la cadena completa; no hay ancla externa. La verificación solo cubre el archivo actual, no los rotados.
- Los archivos rotados con más de `KERN_AUDIT_KEEP` generaciones se eliminan; no hay exportación.
- No cubierto aún: `history/`, replays, `license.key` ni el editor de archivos de usuario (`/api/file`, se escribe con permisos del usuario a propósito). Un fallo a mitad de `restoreBackup` puede dejar una restauración parcial; existe la copia `previa` creada antes de escribir.
- El `manifest.json` protege contra corrupción accidental, no contra un atacante con acceso de escritura al directorio de copias (puede regenerarlo).
- Sin validación manual de `fsync` ni de permisos en Windows (los modos POSIX no equivalen a ACL NTFS).
