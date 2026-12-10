# Especificación maestra

**CELYN · documentación técnica v1.0 | 09-12-2026 (Tijuana)**

**Estado:** propuesta para revisión y aprobación; no acredita implementación nueva. Base: [v0.1.1](https://github.com/CelizD/Celyn/tree/v0.1.1), commit `72964751b96d12e116e1a40e5975bafc00c4f57faf2f7dbf84076e11010dc9a3`.

## Producto y alcance
Lienzo infinito para desarrolladores: paneles de terminal real, editor Monaco, notas, Git, agentes con worktrees, herramientas y automatización. Local-first, sin obligación de cuenta ni nube. Una instancia administra el entorno del usuario del sistema; la colaboración remota no implica aislamiento de múltiples tenants.
## Actores
Propietario local: controla comandos, archivos y configuración. Invitado: solo capacidades explícitamente concedidas, por defecto visor. Mantenedor: desarrolla y publica. Operador comercial: emite licencias sin acceso a datos locales.
## Requisitos funcionales
| ID | Requisito | Aceptación |
|---|---|---|
| FR-01 | Crear/mover/redimensionar paneles, guardar layouts | Recargar y recuperar geometría |
| FR-02 | Terminal PTY persistente durante recarga de UI | Reconexión sin duplicar procesos |
| FR-03 | Editor, notas, búsqueda y Git | Cambios visibles y persistentes |
| FR-04 | Agentes separados por worktree | Cambios aislados; aprobar hunks y commit explícito |
| FR-05 | HTTP, SQL, Docker y hooks | Errores claros; ejecución con identidad local |
| FR-06 | Colaboración y visor temporal | Permisos verificables; revocación inmediata |
| FR-07 | Desktop y CLI | Instalación y arranque reproducible por OS |
| FR-08 | Historial y backup | Retención configurable, restauración verificable |
| FR-09 | Licencia offline | Firma válida, vencimiento, estado claro |
| FR-10 | Integraciones | Tokens cifrados, permisos mínimos, errores sin secretos |
## Requisitos no funcionales
Privacidad local por defecto, no telemetría oculta; accesibilidad de teclado; errores sin impedir trabajo recuperable; límites explícitos de recursos; compatibilidad Windows/macOS/Linux. F06 no introduce nube, SSO o servicio de pagos.
## Invariantes
No ejecutar comandos de contenido recibido salvo acción autorizada; no eliminar worktrees con cambios sin confirmación; preservar layouts y datos en actualizaciones; fallar cerrado en seguridad; los límites deben ser configurables de manera segura.
## Fuera de alcance
SaaS multiusuario, control de acceso corporativo completo, marketplace remoto y servidores de licencias se reservan para decisiones posteriores.
