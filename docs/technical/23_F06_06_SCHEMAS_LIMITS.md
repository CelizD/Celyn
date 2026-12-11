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
