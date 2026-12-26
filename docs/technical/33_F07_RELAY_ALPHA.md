# F07 — Puente para el celular: primera versión (alfa)

**CELYN · 26-12-2026.** **Estado:** implementado y probado en local con un celular simulado; **no publicado, sin revisión externa y sin celular físico**. No acredita la puerta P2 del doc 32 ni autoriza a cobrar.

## 1. Piezas
| Pieza | Archivo |
|---|---|
| Cifrado, compartido por computadora y celular | `packages/daemon/src/remotecrypto.ts` |
| Computadora: conexión, permisos y terminales | `packages/daemon/src/remote.ts` y `/api/remote` |
| Diálogo «Conectar mi celular» | `packages/app/src/phone.ts` |
| Página del celular | `packages/app/remote.html` y `packages/app/src/remote/` |
| Puente | `packages/relay/relay.mjs` |

## 2. Cómo se conecta
1. Al activar, la computadora crea dos claves P-256 (firma y cifrado) y las guarda en la bóveda; con la bóveda bloqueada no se activa. Abre una conexión **saliente** y firma un reto que incluye el nombre del puente. Su código es la huella SHA-256 de la clave de firma.
2. El QR lleva el código, la clave pública de cifrado y un secreto de un solo uso (5 min), detrás de `#`: el navegador no lo envía al puente.
3. Saludo con ECDH de claves efímeras y fijas, HKDF-SHA-256 y AES-256-GCM con contador por sentido. Las dos pantallas enseñan un número de 6 cifras derivado del saludo.
4. El dueño aprueba en la computadora (2 min). Se guarda solo la clave pública del celular; la privada no se puede exportar de su navegador.
5. Las siguientes veces entra sin QR porque demuestra tener esa clave.

## 3. Qué puede hacer un celular
Solo los mensajes de `onMessage`: listar, abrir, crear y cerrar terminales (incluidas las de los agentes), escribir y cambiar el tamaño. No accede a la API, la bóveda ni los ajustes. **Aun así, una terminal equivale a control total de la cuenta de usuario.** Quitar el acceso corta la conexión al momento.

## 4. Amenazas y cobertura
| Amenaza | Estado |
|---|---|
| El puente lee, altera, repite, quita o reordena mensajes | Cubierto: el descifrado falla y se corta. Con pruebas |
| Otro equipo suplanta a la computadora | Cubierto: firma por conexión y puente. Con pruebas |
| Alguien fotografía el QR | Un solo uso, aprobación local y número de 6 cifras |
| Celular perdido | Quitar el acceso desde la computadora. **No hay PIN propio:** depende del bloqueo del celular |
| El puente sirve una página modificada | **Abierto** (doc 32 §5). No anunciar «cifrado de extremo a extremo» |
| Abuso del puente | Límites por IP, conexión, tamaño y tráfico; lista opcional de computadoras. Sin cuentas |
| Metadatos | El puente ve IP, horarios, volumen y códigos. Registra solo conexiones de computadoras, con el código abreviado |

## 5. Pendiente antes de una beta
Celular físico (iOS y Android) y red móvil; prueba de carga; cuentas y segundo factor; origen verificable de la página; evitar que la computadora se suspenda; PIN o huella al abrir; vista de archivos y git; revisión de seguridad externa. Safari puede borrar los datos de webs sin uso: habría que volver a emparejar.
