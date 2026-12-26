# Empezar con Celyn en 5 minutos

Celyn es un lienzo infinito donde colocas terminales reales, editores, notas, git y más. Todo se guarda solo y las terminales siguen vivas aunque cierres la ventana.

![Pantalla de inicio](img/inicio.png)

## 1. Tu primer espacio

Escribe `Ctrl+K` (o pulsa el campo grande) y empieza a teclear lo que quieres hacer: «terminal», «nota», «git»… Lo más usado también está en la **barra lateral**, y el resto en **Más herramientas**. `Ctrl+B` la pliega para dejar más sitio.

- **Mover** un panel: arrastra su barra de título. **Redimensionar**: la esquina inferior derecha.
- **Moverte por el lienzo**: arrastra el fondo, o `Ctrl`+rueda para el zoom. En el móvil, un dedo mueve y dos dedos hacen zoom.
- **Saltar de panel con el teclado**: `Alt`+flechas.

![Un espacio de trabajo](img/espacio.png)

## 2. Lo que más se usa

| Quiero… | Cómo |
|---|---|
| Un proyecto listo | `Ctrl+K` → **Plantilla: Proyecto web** (pide la carpeta y arranca `npm run dev`) |
| Revisar y confirmar cambios | Panel **git**: prepara por archivo o por fragmento, escribe el mensaje y pulsa **Confirmar**; ramas, historial y conflictos están ahí mismo |
| Revisar un PR | Panel **GitHub** o **GitLab**: clic en el PR; clic en un número de línea para comentar |
| Abrir el archivo de un error de la terminal | `Ctrl` + clic en `src/a.ts:12:5` |
| Ver errores de tipos y lint | Panel **Problemas**: un clic salta a la línea |
| Ver qué test falla | Panel **Tests**: **Repetir fallidos** vuelve a lanzar solo esos |
| Parar un programa de Node a mitad | Panel **Depurador**: clic en el número de línea y **Depurar** |
| Ver si todo pasa | Panel **Estado**: indicador verde o rojo de test, lint y build |
| Buscar en el código | Panel **Buscar**; un clic abre el archivo en esa línea. Reemplazar tiene **Deshacer** |
| Varias terminales en un panel | Botón **+** y **Dividir** dentro de la terminal |
| Apuntar ideas | **Nota** con Markdown y vista previa |
| Dictar en vez de escribir | Micrófono de la barra de abajo; revisa el texto y pulsa **Insertar** |
| Pedirle algo a un agente hablando | Barra lateral → **Hablar con un agente**; cuando termina, Celyn te lee el resumen |
| Recordar un comando de ayer | Panel **Historial**: busca en todo lo que escribiste |
| Editar `.env` sin enseñar secretos | Panel **Variables** (valores ocultos; avisa si falta en `.gitignore`) |
| Unir dos paneles | `Ctrl+K` → «enlazar». Entre dos agentes, la flecha pasa el resultado del primero al segundo |

![Barra lateral](img/menu.png)

## 3. Compartir y usar desde el móvil

- **Enseñar una terminal**: `Ctrl+K` → «Compartir terminal activa en solo lectura». El enlace caduca y Celyn tacha los tokens y claves que detecta. Quien lo abra no puede escribir.
- **Controlar la computadora desde el celular, estés donde estés** (alfa): `Ctrl+K` → «Conectar mi celular…», escribe la dirección del puente, pulsa Activar y muestra el código QR. Escanéalo con la cámara, comprueba que los dos aparatos enseñan el mismo número y pulsa Permitir. Después el celular entra solo; en ese mismo diálogo puedes quitarle el acceso. La computadora tiene que estar encendida, sin suspender y con Celyn abierto.
- **Usar Celyn desde el móvil** (misma wifi): exige HTTPS y un token; no basta con abrir el puerto. En la aplicación de escritorio, configura `KERN_TLS_CERT`, `KERN_TLS_KEY` y `KERN_TLS_HOST` (o sus equivalentes `CELYN_*`), abre `Ctrl+K` → «Acceso desde el móvil: activar» y luego «Abrir Celyn en el móvil (código QR)». El QR lleva una invitación de un solo uso que caduca a los 5 minutos. Sin TLS, Celyn rechaza activarlo. Detalles y modo headless (`kern serve`) en el [README](../README.md).

## 4. Privacidad

- Los tokens (GitHub, GitLab…) se guardan **cifrados** con el llavero del sistema cuando está disponible; la pantalla de cuentas indica si lo están.
- El historial de terminales **tacha secretos antes de guardarlos** y borra lo antiguo (30 días por defecto): `Ctrl+K` → «Historial: …».

## 5. Aspecto

`Ctrl+K` → «Cambiar tema», o «Tema automático» para que siga al sistema o a la hora del día.

![Tema oscuro](img/oscuro.png)

Más detalle de cada función en el [README](../README.md).
