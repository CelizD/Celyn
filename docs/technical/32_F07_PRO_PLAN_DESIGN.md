# F07 — Diseño del plan Pro (acceso remoto desde el celular)

**CELYN · propuesta de diseño, 12-12-2026.** **Estado:** propuesta para decisión del propietario; **no acredita implementación** y no autoriza cobrar. Respeta ADR-018 (F07 después de F06): hoy F06 no está cerrada (docs 30–31). Introduce una decisión que **modifica el alcance de ADR-002** (local-first), por lo que requiere un ADR nuevo (borrador en §12).

## 1. Objetivo y alcance
Vender un plan **Pro de ~9–10 USD/mes** cuyo valor principal es **controlar Celyn de tu computadora desde el celular** sin configurar redes, certificados ni VPN. Infraestructura propia del propietario: servidor IONOS de 6 vCPU, 8 GB RAM y 240 GB de disco.

**Dentro:** cuentas y suscripciones, relé de conexión (celular ↔ PC), emparejamiento de dispositivos, licencia Pro, operación del servidor.
**Fuera (por ahora):** apps nativas de tienda, equipos/organizaciones, almacenamiento de datos de usuarios en la nube, sincronización de layouts.
**Límite duro de la propuesta:** el servidor **nunca debe poder leer** el contenido de terminales ni archivos (§5), y el acceso remoto es **opt-in por dispositivo**.

## 2. Qué existe hoy y qué cambia
| Pieza | Hoy | Para Pro |
|---|---|---|
| Acceso móvil | Directo por LAN/VPN con TLS propio, invitación de un solo uso 5 min, cookie `Secure/HttpOnly` (docs 17–19) | Sigue igual como modo gratuito/avanzado |
| Licencia | `KERN-<datos>.<firma>` Ed25519 offline, `plan`, `exp` (doc 08, ADR-017); clave pública vacía; `buy` vacío | Plan `pro` con vencimiento; emisión tras pago |
| Servidor propio | No existe | Servicio «Celyn Cloud» (cuentas, relé, webhooks) |
| Cobro | No existe | Proveedor externo (§8) |

## 3. Opciones de conexión (decisión pendiente)
| | A. Guía con Tailscale del usuario | B. Relé propio (túnel por servidor) | C. P2P (WebRTC) + señalización + TURN |
|---|---|---|---|
| Qué hace el servidor | Solo cuentas/licencias | Reenvía todo el tráfico | Presenta a los dos extremos; reenvía solo si no hay ruta directa |
| «Funciona sin configurar» | No (instalar Tailscale) | **Sí** | **Sí** |
| Ancho de banda en tu servidor | Ninguno | **Todo el tráfico** | Bajo (señalización) + TURN en ~10–20 % de casos (estimación) |
| Complejidad de construir | Baja | Media | Alta |
| Riesgo operativo | Bajo | Alto: servicio crítico siempre arriba | Medio-alto |
| Tiempo estimado hasta venderlo | semanas | 2–3 meses | 3–5 meses |
**Recomendación:** vender **A** primero (valida si hay demanda sin servidor de acceso) y construir **B** como alfa cerrada para validar la experiencia; pasar a **C** solo si el ancho de banda o la latencia lo exigen. El resto del documento diseña **B**, que es lo que cabe en un solo servidor y se puede evolucionar hacia C.

## 4. Arquitectura propuesta (opción B) en el servidor IONOS
```
Celular (navegador/PWA) ──HTTPS/WSS──► Caddy :443 ──► celyn-cloud (Node) ◄──WSS saliente── Daemon Celyn en la PC
                                           │                │
                                      Let's Encrypt     SQLite/Postgres (cuentas, dispositivos, estado de suscripción)
```
- **Caddy**: único proceso público (80/443); TLS automático; límites de tamaño/tiempo; cabeceras de seguridad.
- **celyn-cloud** (Node, usuario sin privilegios, systemd con `NoNewPrivileges`, `ProtectSystem=strict`): API de cuentas, emparejamiento, relé WebSocket, webhooks de pago.
- **Base de datos:** SQLite en modo WAL para el inicio (un servidor, pocos miles de cuentas); migrar a Postgres local si crece. Backups cifrados (restic) a un destino **fuera** del servidor, con prueba de restauración.
- **Daemon en la PC:** agente opcional que abre una conexión **saliente** (WSS) al relé; no se abre ningún puerto en la casa del cliente. Desactivado por defecto.
- Un solo servidor es **un único punto de fallo**: sin alta disponibilidad. Se declara en los términos y se mide con un monitor externo.

## 5. Modelo de seguridad (lo más importante)
**Activo a proteger:** una sesión remota equivale a **una terminal completa en la PC del cliente**.

| Amenaza | Control propuesto |
|---|---|
| Robo de cuenta → acceso a todos los PC | 2FA obligatorio (TOTP o passkey) para activar acceso remoto; **aprobación local en la PC** al emparejar cada celular; límite de sesiones y cierre por inactividad |
| Servidor comprometido (o administrador malicioso) lee terminales | Cifrado **de extremo a extremo** entre PC y celular: el relé reenvía fotogramas opacos. Emparejamiento por QR mostrado en la PC (contiene la clave pública del dispositivo y un secreto de un solo uso); claves de sesión por X25519 + ChaCha20-Poly1305/AES-GCM; reproducción evitada con contadores |
| El servidor entrega el JavaScript del cliente | **Riesgo abierto:** si el relé sirve la app, un relé comprometido podría servir un cliente malicioso y el E2E sería nominal. Mitigación: cliente servido desde otro dominio/origen con integridad verificable, y a medio plazo app nativa/PWA instalada con actualizaciones firmadas. **No afirmar «E2E» al público hasta resolverlo.** |
| Suplantación de dispositivo | Cada daemon genera un par Ed25519; el servidor guarda solo la pública; el relé exige firma del reto |
| Suscripción vencida con sesión abierta | Comprobación en cada conexión y cada N minutos; al vencer, cierre de sesión (los datos locales no se tocan) |
| Webhook falso o repetido | Firma del proveedor verificada, idempotencia por id de evento, sin confiar en datos del cliente |
| Abuso (relé usado como infraestructura de ataque) | Límites de ancho de banda/conexiones por cuenta, registro mínimo de metadatos, términos de uso y proceso de baja |
| DoS | Caddy con límites + capa externa opcional (p. ej. proxy de un CDN para HTTP; WebSocket permitido pero el CDN vería metadatos) |
| Pérdida del celular | Revocar dispositivo desde la cuenta y desde la PC; cierre inmediato de WS (existe revocación activa, ADR-008) |

**Reglas fijas:** el daemon nunca se expone a Internet; el relé no persiste contenido ni lo registra; los registros del servidor guardan solo cuenta, dispositivo, fechas, bytes y errores, con retención corta definida.

## 6. Servidor IONOS: endurecimiento mínimo
SSH solo con llave, sin root ni contraseñas; firewall con solo 22 (limitado), 80 y 443; actualizaciones de seguridad automáticas; fail2ban; usuarios separados por servicio; secretos fuera del repositorio (archivos 0600 o credenciales de systemd); registro de acceso rotado; monitoreo externo de disponibilidad; reloj sincronizado; prueba de restauración trimestral. El tráfico incluido y los límites de red del contrato **hay que verificarlos con IONOS** antes de prometer nada.

## 7. Capacidad (estimación sin medir)
Una terminal activa genera del orden de unos KB/s; una conexión WebSocket en Node consume del orden de decenas de KB de memoria. Con 8 GB, la memoria **no** debería ser el límite en el rango de miles de conexiones simultáneas; lo serán **ancho de banda, descriptores de archivo, CPU de cifrado/TLS y la política de tráfico del contrato**. Estas cifras son hipótesis: se validan con una prueba de carga (AT-P5) antes de fijar un tope de usuarios.

## 8. Cobro y licencia
- **Proveedor:** (a) *merchant of record* (Paddle, Lemon Squeezy): facturan y gestionan impuestos por ti; comisión mayor. (b) Stripe: más control; impuestos y facturación quedan de tu lado. Consulta tarifas y disponibilidad en México vigentes antes de elegir. **No se almacenan datos de tarjeta.**
- **Flujo:** compra → webhook firmado → servicio marca la suscripción como activa y registra el evento (idempotente) → el cliente activa Pro iniciando sesión en la app.
- **Dos derechos distintos:** (1) *servicio remoto*: se autoriza **en el servidor** por estado de suscripción; (2) *funciones locales Pro*: licencia `KERN-` de corta duración renovada mientras la suscripción esté activa, firmada por un **firmador aislado**. La clave privada de licencias **no vive en el servidor web** (ADR-017); decisión pendiente: firmador manual/por lotes vs. firmador automático con clave protegida y registro de emisión.
- Reembolsos, cancelación, prorrateo y período de gracia: política escrita antes de cobrar (doc 08).

## 9. Prerrequisitos antes de cobrar (puertas)
1. **F06 cerrada:** `main` protegida, AT-01…AT-13 con evidencia (doc 30).
2. **Instaladores firmados** (Windows y Apple; AT-10). Cobrar por un `.exe` sin firmar daña la confianza y las ventas.
3. **Revisión humana independiente** del código de autenticación, emparejamiento y cifrado, y una prueba de penetración externa antes de la beta de pago.
4. **Textos legales** (términos, privacidad —el relé trata metadatos personales—, reembolsos), con asesor competente. Aviso: yo no doy asesoría legal.
5. **Plan de incidentes:** qué hacer y a quién avisar si hay una fuga.

## 10. Fases y pruebas de aceptación
| Fase | Entrega | Puerta |
|---|---|---|
| P0 | Cerrar F06 + firma | Doc 30 sin pendientes bloqueantes |
| P1 | Pro v1: licencia de pago + guía Tailscale (opción A); web con enlace de compra; webhooks idempotentes | AT-P1: compra sandbox, webhook duplicado, licencia vencida/alterada, cambio de reloj |
| P2 | Alfa del relé (invitados, gratis): cuentas, 2FA, emparejamiento, E2E, revocación | AT-P2: suplantación de dispositivo, repetición de fotogramas, relé que altera fotogramas, revocación inmediata |
| P3 | Beta de pago limitada | AT-P3: suscripción vencida con sesión abierta, restauración de backup, rotación de claves |
| P4 | Disponibilidad general | AT-P5: prueba de carga y tope declarado; pentest externo sin críticos/altos |

## 11. Costos y economía (a verificar)
Costos propios: servidor (ya lo tienes), dominio, correo transaccional, destino de backups, monitoreo, comisión del proveedor de cobro y **tu tiempo de soporte y operación**, que suele ser el costo dominante. Con ~9–10 USD/mes el margen por usuario es alto en infraestructura y bajo en soporte: define horarios y alcance de soporte antes de vender.

## 12. Borrador ADR-019 (para decisión)
**Decisión propuesta:** añadir un servicio opcional «Celyn Cloud» con relé cifrado de extremo a extremo; el producto sigue siendo local-first (ADR-002) y funciona sin cuenta. **Riesgo:** pasa a existir operación 24×7 y responsabilidad por incidentes; ver §5 y §9.

## 13. Decisiones que necesito del propietario
1. ¿Empezamos por la opción A (guía Tailscale) o directo por el relé B?
2. Dominio para el servicio (el sitio menciona `celyn.dev` como posibilidad; no está registrado por mí).
3. Proveedor de cobro (MoR vs. Stripe) y forma legal desde la que vendes.
4. ¿Quién firma las licencias y dónde se custodia la clave privada?
5. ¿Qué nivel de soporte prometes?
6. ¿Aceptas que no se cobre hasta cerrar F06, firmar instaladores y pasar una revisión externa de seguridad?

## 14. Límites de este documento
**Actualización 26-12-2026:** el propietario eligió la opción B; hay una primera versión del relé, sin cuentas ni cobro, descrita en el doc 33. Las cifras de capacidad y los tiempos son estimaciones. No se ha verificado el contrato de IONOS, la disponibilidad de proveedores de pago ni requisitos fiscales. No es asesoría legal ni fiscal.
