# F06.02 — Ciclo de vida de sesiones e invitaciones

Estado: segundo incremento, pendiente CI y cierre. Base main bbd3626; PR #3 integrado tras CI #66/#67.

- Inactividad 30 minutos en servidor, duración absoluta 8 horas, revalidación de mensajes WS antes del despacho. La actividad HTTP de la aplicación también renueva inactividad.
- QR de acceso móvil solicita POST autenticado a /api/lan; invita con credencial opaca aleatoria de 5 minutos y un único intercambio en GET /; redirección sin credencial. GET /api/lan no emite credenciales. El maestro no aparece en QR.
- Desktop elimina la credencial LAN al desactivar, genera otra al reactivar. Reiniciar el daemon invalida las sesiones/invitaciones en memoria.
- Pruebas unitarias de expiración absoluta, inactividad y consumo único; E2E desktop verifica intercambio y rechazo de reutilización.

Pendientes: transporte cifrado obligatorio y cookie Secure, eliminar uso heredado del token maestro en URLs fuera de loopback, rotación general de credenciales no desktop y revisión de política de origen. No exponer daemon a internet ni cerrar AT-02. Protección de main pendiente F06.01.
