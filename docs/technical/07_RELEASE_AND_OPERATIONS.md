# Distribución, operaciones y recuperación

**CELYN · documentación técnica v1.0 | 09-12-2026 (Tijuana)**

**Estado:** propuesta para revisión y aprobación; no acredita implementación nueva. Base: [v0.1.1](https://github.com/CelizD/Celyn/tree/v0.1.1), commit `72964751b96d12e116e1a40e5975bafc00c4f57faf2f7dbf84076e11010dc9a3`.

## Gobierno
Crear main desde commit revisado, conservar rama histórica y etiquetas; protección con PR y checks obligatorios; develop opcional, no imponer complejidad si equipo pequeño. No reescribir historia ni mover tags publicados. CI y release con permisos mínimos separados.
## Pipeline objetivo
Checkout compatible SHA-256 sin interpolación no confiable; Node 22 fijado; npm ci con lock; lint/type/test/build/E2E; escaneo raíz y desktop; matriz OS; generar SBOM, hash SHA-256 y procedencia; firmar/notarizar; smoke instalación; publicar solo desde tag aprobado. Acciones fijadas por SHA cuando posible. No usar continue-on-error para gates.
## Entrega
Release candidata v0.2.0-rc.1 (propuesta), después v0.2.0 si F06 aprobada. Artefactos NSIS/AppImage/DMG, metadatos updater, manifest de hashes, notas y requisitos por OS. No publicar sin revisar arquitectura de macOS y compatibilidad Windows/Linux.
## Firma
Certificado Windows y Apple Developer/notarización dependen de cuentas y costos; custodiar claves en almacenes CI, nunca repositorio. Si no disponibles, mantener beta local no firmada claramente identificada y bloquear aprobación de producción.
## Operación
Por defecto local; soporte remoto únicamente mediante autenticación y transporte cifrado. Logs técnicos sin secretos. Documentar ubicación de datos, backup, exportación, recuperación y procedimiento para revocar sesiones.
## Rollback
Detener rollout; identificar release y hash afectados; publicar aviso, revocar credenciales si aplica; instalar versión anterior compatible desde fuente verificada. Restaurar backup previo si migración incompatible; no sobrescribir datos actuales sin copia. Probar antes de liberar.
## Evidencias actuales
CI #54 e instalador #19 exitosos; firma deshabilitada, pruebas de escritorio toleran error, no validación independiente en máquinas reales.
