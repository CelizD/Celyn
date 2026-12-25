# F06.01 — Normalización del repositorio y gobernanza

**Estado:** iniciado, no cerrado. PR #1 integrado tras CI #57/#58 verde; main creada desde f3c73ea189e59343a90cd6bf883fecfc21528e5592e801880d66de26dcb08b08. Rama predeterminada y reglas de protección pendientes de configurar/verificar. 
**Aprobación:** el propietario aprobó expresamente ADR-001 a ADR-018 en la conversación del 9 de diciembre de 2026 (Tijuana).

## Política
- Rama estable main; preservar rama histórica y tags existentes.
- Cambios mediante PR desde feature/*, fix/*, security/* o docs/*.
- No forzar actualizaciones ni eliminar ramas históricas sin necesidad.
- Exigir revisión y checks CI; fallos no deben permitir merge.
- Versión de software: conservar v0.1.1 publicada; próxima candidata v0.2.0-rc.1. No mover tags.
- Identificadores internos kern, rutas y licencias permanecen compatibles hasta F06.11.

## Evidencias y aceptación
| Control | Evidencia requerida |
|---|---|
| ADR | Registro de aprobación del propietario |
| main | SHA de rama y verificación de rama predeterminada |
| Protección | Configuración efectiva de PR, checks y restricción de force push |
| PR | Plantilla, revisión y evidencia CI |
| Versiones | Tags históricos intactos; política documentada |
| AT-01 | PR con prueba fallida no puede integrarse |

No declarar F06.01 cerrado mientras falte configurar o verificar la protección real y ejecutar AT-01. F06.09 endurecerá todas las pruebas actualmente tolerantes a fallos.
