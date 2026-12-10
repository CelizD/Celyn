# Guía de contribución (propuesta)

**CELYN · documentación técnica v1.0 | 09-12-2026 (Tijuana)**

**Estado:** propuesta para revisión y aprobación; no acredita implementación nueva. Base: [v0.1.1](https://github.com/CelizD/Celyn/tree/v0.1.1), commit `72964751b96d12e116e1a40e5975bafc00c4f57faf2f7dbf84076e11010dc9a3`.

1. Crear rama feature/fix/security desde main una vez establecida. No editar tags.
2. Leer arquitectura, ADR y matriz AT; acotar alcance y no introducir dependencias injustificadas.
3. npm ci, npm run check, npm run e2e; pruebas desktop cuando afecte IPC/daemon.
4. PR: explicar cambio, riesgo, migración, escenarios negativos, evidencia y rollback. No subir secretos ni KERN_HOME.
5. Revisión y checks obligatorios. Cada excepción debe tener justificación, dueño y fecha; críticos no exceptuables para producción.
6. Actualizar documentación y CHANGELOG. Reportar vulnerabilidades en privado, no en issues públicos.
