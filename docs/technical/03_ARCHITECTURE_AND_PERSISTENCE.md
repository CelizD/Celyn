# Arquitectura y persistencia

**CELYN · documentación técnica v1.0 | 09-12-2026 (Tijuana)**

**Estado:** propuesta para revisión y aprobación; no acredita implementación nueva. Base: [v0.1.1](https://github.com/CelizD/Celyn/tree/v0.1.1), commit `72964751b96d12e116e1a40e5975bafc00c4f57faf2f7dbf84076e11010dc9a3`.

## Componentes
| Capa | Actual | Responsabilidad |
|---|---|---|
| packages/app | TypeScript, Vite, Monaco, xterm | UI, canvas, paneles, estado |
| packages/daemon | Node, ws, node-pty | HTTP/WS, terminal, archivos, agentes |
| desktop | Electron, preload, updater | Ciclo de vida, ventana, IPC, instalación |
| site | HTML/CSS/JS | Información y distribución |
| scripts | Node/TS | Bundling, distribución, licencia |
## Límites de confianza
UI→daemon: HTTP/WS autenticado, esquemas y límites. Electron renderer→main: IPC tipado, autorización del frame. Daemon→OS: operaciones privilegiadas del usuario, no sandbox de ejecución de comandos. Daemon→servicios: TLS y credenciales restringidas.
## Almacenamiento
| Dato | Ubicación actual | Requisito F06 |
|---|---|---|
| Layouts | ~/.kern/layouts/*.json | Escritura atómica, esquema versionado, evitar colisiones de nombre |
| Historial/replays | ~/.kern/history, replays | Retención, redacción; no afirmar que todo secreto se detecta |
| Configuración | ~/.kern/settings.json | Validación, recuperación sin perder original |
| Secretos | ~/.kern/secrets.json + keychain | Cifrado obligatorio o desbloqueo explícito |
| Auditoría | ~/.kern/audit.log | Rotación, permisos, errores observables |
| Backup | ~/.kern/backups | Inventario, manifiesto de integridad y restauración en staging |
| Licencia | ~/.kern/license.key | Permisos, verificación, no registrar clave |
No existe base central; PostgreSQL/MySQL/SQLite son destinos de cliente SQL, no requisito de infraestructura propia.
## Consistencia y recuperación
Escrituras críticas: validación → archivo temporal mismo volumen → fsync cuando aplique → rename → verificación; lock o serialización para escritores concurrentes. Si archivo está dañado conservar copia y mostrar recuperación. Backup previo a migración; no borrar original hasta validar. Probar actualización desde v0.1.1, restauración incompleta, interrupción y downgrade compatible o explícitamente bloqueado.
## Propuesta de contratos
Extraer rutas por capacidad: auth, terminal, workspace, integrations, settings, backup, audit. Middleware central para identidad, origen, tamaño, error y auditoría. Separar adapters del dominio sin reescritura total.
