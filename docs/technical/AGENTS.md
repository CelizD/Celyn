# Instrucciones para agentes de desarrollo

**CELYN · documentación técnica v1.0 | 09-12-2026 (Tijuana)**

**Estado:** propuesta para revisión y aprobación; no acredita implementación nueva. Base: [v0.1.1](https://github.com/CelizD/Celyn/tree/v0.1.1), commit `72964751b96d12e116e1a40e5975bafc00c4f57faf2f7dbf84076e11010dc9a3`.

## Reglas
- Antes de tocar código: leer documentos 02–10, inspeccionar git status y verificar rama/commit.
- Trabajar un bloque F06 por PR; no fusionar sin autorización y checks verdes.
- No publicar secretos, tokens, private.pem, KERN_HOME ni datos reales.
- No ejecutar comandos sobre repositorios ajenos ni shell externa no autorizada.
- Conservar compatibilidad de CLI kern, rutas, datos y licencias; migraciones reversibles.
- No reducir seguridad ni desactivar pruebas para lograr CI verde.
- Test negativo y regresión por hallazgo; usar fixtures aisladas.
## Entrega
Resumen, archivos, pruebas y resultados reales, evidencias GitHub, riesgo residual y siguientes pendientes. Distinguir no ejecutado, fallido y aprobado. No declarar cierre sin acta e identificación de commit.
