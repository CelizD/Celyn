# Índice y control documental

**CELYN · documentación técnica v1.0 | 09-12-2026 (Tijuana)**

**Estado:** propuesta para revisión y aprobación; no acredita implementación nueva. Base: [v0.1.1](https://github.com/CelizD/Celyn/tree/v0.1.1), commit `72964751b96d12e116e1a40e5975bafc00c4f57faf2f7dbf84076e11010dc9a3`.

## Objetivo
Establecer la línea base funcional, arquitectura, riesgos y contratos de desarrollo antes de iniciar F06. Celyn (antes Kern) es un espacio de trabajo local de desarrollo, no un SaaS multiusuario.
## Orden de lectura
01 auditoría; 02 especificación maestra; 03 arquitectura y persistencia; 04 seguridad; 05 contratos API; 06 pruebas; 07 entrega; 08 licencias; 09 hoja de ruta; 10 decisiones; CONTRIBUTING.md (contribución); SECURITY.md (seguridad pública); 33 puente para el celular, alfa (`33_F07_RELAY_ALPHA.md`); CHANGELOG.md (historial); AGENTS.md (agentes); 15 acta de línea base. Integridad: `SHA256SUMS.txt`.
## Control
La versión 1.0 de los documentos no cambia la versión de software. Versión de software: la fuente de verdad es la etiqueta git (`v0.1.1` → commit base); los `package.json` conservan `0.0.1` como marcador y `release.yml` fija la versión del instalador desde la etiqueta. Los requisitos MUST son obligatorios para una fase aprobada; SHOULD son recomendados. La evidencia observada se distingue de criterios futuros. Las decisiones pendientes requieren registro en 10. No almacenar credenciales, datos de usuarios ni certificados en este paquete.
## Fuentes
Repositorio Celyn v0.1.1, README, docs/guia.md, packages, desktop y workflows. CI #54: https://github.com/CelizD/Celyn/actions/runs/48223354982 ; instalador #19: https://github.com/CelizD/Celyn/actions/runs/48223354955 .
