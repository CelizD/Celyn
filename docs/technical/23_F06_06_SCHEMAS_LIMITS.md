# F06.06 — Validación de esquemas y límites

Estado: candidato, pendiente de CI y autorización de integración. Base: F06.05.

| Control | Valor predeterminado | Respuesta |
|---|---:|---|
| HTTP JSON (incluye chunked) | 2 MiB | 413, conexión cerrada |
| Profundidad / nodos JSON | 32 / 25 000 | 400 |
| Tiempo de recepción del cuerpo | 15 s | 408 |
| Solicitudes simultáneas | 32 | 429 |
| API y upgrades globales | 120/s, ráfaga 240 | 429 / handshake rechazado |
| URL | 8192 caracteres | 414 |
| WS máximo | 256 KiB, sin compresión | 1009 |
| WS por conexión | 100/s, ráfaga 200 | 1008 |
| WS pendientes | 32 y 512 KiB por conexión | 1008 |
| Conexiones WS | 64 incluidas invitados | handshake rechazado |
| PTY globales (incluidos agentes) | 128 | operación rechazada |
| Salida WS en espera | 512 KiB | desconexión |
| Archivo de entorno PTY | 128 KiB | ignorado |

Variables de ajuste: KERN_MAX_BODY_BYTES, KERN_MAX_WS_BYTES, KERN_MAX_TERMINALS, KERN_MAX_WS_CLIENTS, KERN_MAX_HTTP_ACTIVE, KERN_HTTP_RATE, KERN_WS_RATE; valores positivos enteros y techos absolutos en limits.ts. No desactivan los límites.

JSON inválido, primitivos, claves de contaminación de prototipos y estructuras excesivas se rechazan antes del despacho; hooks admite arrays por compatibilidad. Campos de rutas de mayor riesgo tienen validación de tipo y tamaño; los contratos existentes de cada ruta siguen aplicando. WS valida operaciones create/input/resize/kill, identificador, dimensiones y datos antes de ejecutar. El modo invitado sigue sin poder ejecutar comandos. Las cuotas son locales al daemon, no por institución.

AT-06: limits.test.ts y kern.test.mjs ejercitan JSON excesivo/deformado, chunked, tipos, profundidad, frames grandes, frecuencia, cuota PTY y disponibilidad posterior. Resultados efectivos sujetos a CI; no se afirma cierre antes de observarlo.

Riesgos residuales: no constituye aislamiento OS/cgroups, garantía de memoria total, ni todos los esquemas semánticos de rutas históricas; los procesos lanzados por el propietario y respuestas externas requieren límites propios. La tasa global puede afectar usuarios legítimos bajo carga; ajustar dentro de los techos. Pruebas prolongadas de carga, concurrencia HTTP y medición de RSS pendientes.

## Evidencia y refuerzo (10-12-2026)
CI #84 (push) pasó en Linux, Windows y macOS. CI #85 (PR) pasó Linux y Windows; macOS falló por timeout de la prueba existente del depurador TypeScript y se solicitó reejecución. En Linux CI #85: 85 unitarias aprobadas, 3 omitidas; 71 E2E aprobadas, una omitida (incluye AT-06 aprobado); 4 escritorio aprobadas. Los registros npm informaron 6 vulnerabilidades raíz y 24 de escritorio; no se acredita ausencia de vulnerabilidades.

Refuerzo candidato: validación tipada de rutas históricas, rechazo de alias YAML y estructuras excesivas, límite de respuesta externa HTTP durante streaming, cuota activa conservada hasta finalizar el handler incluso si el cliente desconecta, prueba de saturación simultánea y 100 entradas inválidas consecutivas. Evidencia de auditoría npm diferenciada total/producción para raíz y escritorio. No se declara aptitud de producción mientras no se clasifiquen y resuelvan los hallazgos aplicables. Medición RSS prolongada y aislamiento de procesos externos siguen pendientes.

## Clasificación de auditoría (CI #87, commit a074208)
- Raíz total: 6 (3 moderadas, 1 alta, 2 críticas); producción npm: 0. Vitest/tinypool críticos, Vite alto, @vitest/mocker, esbuild y vite-node moderados. Actualización mayor necesaria según npm: Vitest 5.1.2 y Vite 8.4.2.
- Escritorio total: 24 (11 moderadas, 12 altas, 1 crítica); producción npm: 0. Electron alto, electron-builder alto y tar crítico, además de dependencias transitivas del empaquetado. Electron es runtime distribuido aunque esté declarado como devDependency, por lo que el resultado omit=dev NO acredita seguridad del instalador. Remediación propuesta por npm: Electron 45.7.0 y electron-builder 26.18.0, con verificación de compatibilidad, lockfiles y distribución. No se autoriza producción hasta resolver hallazgos aplicables.
- CI #87: Linux/Windows/macOS aprobados; 72 E2E, 1 omitida, 0 fallos; AT-06 original y saturación HTTP + 100 peticiones inválidas aprobadas. CI #86: Linux falló exclusivamente en limpieza de fixture (ENOTEMPTY); se refuerza reintento de eliminación y timeout de AT-06 sin omitir pruebas.
- Evidencias: https://github.com/CelizD/Celyn/actions/runs/48722139035 y https://github.com/CelizD/Celyn/actions/runs/48722133962 .

## Remediación de dependencias y resistencia
Actualización de Vitest 5.1.2, Vite 8.4.2, Electron 45.7.0 y familia Electron Builder 26.18.x mediante npm y lockfiles regenerados. Override específico tar 8.1.7 elimina los hallazgos altos de esa dependencia; requiere validación de empaquetado. Auditoría local: raíz 0; escritorio 11 moderadas, 0 altas, 0 críticas (glob/minimatch y cadena de empaquetado); no se aplica downgrade forzado de electron-builder. Las moderadas remanentes requieren revisión de compatibilidad de empaquetadores en F06.08; no se declara auditoría totalmente limpia. npm run check local: tipos, 86 unitarias aprobadas, 3 omitidas, y build Vite aprobados. Nuevo gate Linux AT-06 soak: 60 segundos de solicitudes inválidas concurrentes, RSS real del proceso daemon y recuperación, sin endpoint de métricas expuesto. El umbral de crecimiento es 128 MiB; resultados de ejecución deben verificarse en CI. No equivale a garantía de consumo de recursos de procesos externos.

Prueba local 60 s: 10 008 solicitudes rechazadas; RSS base 89 072 KiB, pico 101 464 KiB, final 98 384 KiB; crecimiento 12 392 KiB (umbral 131 072 KiB); servicio saludable al terminar.
