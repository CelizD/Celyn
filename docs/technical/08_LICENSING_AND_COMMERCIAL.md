# Licenciamiento y preparación comercial

**CELYN · documentación técnica v1.0 | 09-12-2026 (Tijuana)**

**Estado:** propuesta para revisión y aprobación; no acredita implementación nueva. Base: [v0.1.1](https://github.com/CelizD/Celyn/tree/v0.1.1), commit `72964751b96d12e116e1a40e5975bafc00c4f57faf2f7dbf84076e11010dc9a3`.

## Base vigente observada
LICENSE PolyForm Noncommercial 1.0.0; historial anterior MIT según README. No afirmar que cambios retroactivos revocan derechos adquiridos. Validar aplicación legal con asesor competente antes de la venta.
## Motor existente
Ed25519, formato KERN-<payload>.<firma>, id/name/plan/iat/exp, validación offline, public key vacía por defecto. La clave privada se genera fuera del repositorio. El código no bloquea uso sin licencia y una licencia offline puede copiarse.
## Requisitos F07
- Política comercial escrita, alcance por usuario/dispositivo/organización, soporte y reembolsos definidos con revisión legal.
- Operación de emisión: generar clave privada en dispositivo controlado; respaldo cifrado, acceso restringido y rotación; insertar solo pública.
- Verificación: firma válida, expiración, fechas coherentes, longitud y esquema; preservar compatibilidad KERN-.
- Registro de emisión mínimo: id, destinatario, plan, fechas, estado; evitar datos de pago sensibles.
- Portal/pagos opcionales mediante proveedor externo; nunca almacenar datos de tarjeta; webhook autenticado e idempotente si se automatiza.
- Revocación offline: explicar limitación; listas firmadas o licencias de corta duración con renovación son decisiones pendientes.
## Aceptación
Pruebas clave válida, firma alterada, vencida, sin pública, rotación, actualización, pérdida de clave y cambio de reloj. Validar compra sandbox y duplicación de webhook antes del cobro real. Actualmente buy vacío y pública vacía: no vender todavía mediante el flujo no configurado.
