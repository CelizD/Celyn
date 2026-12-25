# F06.03 — Electron, WebView e IPC (AT-03)

Base: PR #4 fusionado en main, commit 71e4373737b25eb5dbf773e0af2dd45b063b20fbf932284664bf0826fc3841e9.
Candidato a revisión, no acredita fusión ni cierre.

- Electron inicia exclusivamente su propio daemon. Desafío aleatorio HMAC-SHA256 con clave efímera del proceso hijo, comparada en tiempo constante. El desafío no envía credenciales ni acepta un simple HTTP 200. Si el daemon termina, se cierra la ventana; un puerto ocupado impide iniciar.
- El daemon desktop local requiere token efímero aleatorio (LAN conserva su token configurado). El intercambio inicial usa Authorization y cookie de sesión; no URL con credenciales. Las variables privadas se retiran del entorno antes de crear agentes/terminales.
- Ventana privilegiada con sandbox, contextIsolation, nodeIntegration false, webSecurity. Navegación/redirecciones restringidas a la raíz y origen exactos del daemon; enlaces externos solo HTTP/HTTPS sin credenciales.
- IPC: verifica WebContents, frame principal y origen/ruta exactos; LAN acepta exclusivamente booleanos. Preload no expone ipcRenderer ni objeto de evento. Captura rápida solo a ventana verificada.
- WebView: partición separada de la interfaz (cookies separadas), sandbox y Node deshabilitado; elimina preloads, bloquea popups, permisos, descargas y destino con puerto del daemon, incluso alias. Navegación HTTP/HTTPS; no esquemas privilegiados. Iframe web sin allow-same-origin ni popups.
- Plugins ejecutan código privilegiado (no sandbox): deshabilitados por defecto; opt-in explícito KERN_ENABLE_TRUSTED_PLUGINS=1. CSP limita frames a HTTP/HTTPS; script inline de arranque y estilos dinámicos existentes se mantienen por compatibilidad.
- Pruebas AT-03: daemon impostor no recibe credencial ni navegación, IPC rechaza valor no booleano, guest no tiene bridge ni Node, navegación al daemon bloqueada, preferencias del sandbox, regresiones terminal/editor/diálogos/LAN.
- CI Linux usa --no-sandbox en Playwright por el runner; comprueba configuración, no prueba aislamiento del kernel en ese entorno. Validación de instaladores firmados queda para F06.10. Un administrador o proceso local con acceso a memoria del mismo usuario queda fuera de garantías. No se declara protección administrativa de main ni producción lista.
