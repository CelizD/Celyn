# Página de Celyn (celyn.dev)

HTML y CSS estáticos, sin dependencias ni analíticas. Ajustes en `config.js` (enlace de descarga, enlace de pago de Stripe, contacto).

- `_headers`: cabeceras de seguridad y caché que Cloudflare Pages aplica solo.
- `CNAME`: solo lo usa GitHub Pages; en Cloudflare Pages se ignora.
- Cuando tengas el enlace de pago, ponlo en `buy` y los botones pasan de «Pedir licencia» a «Comprar».

## Publicar en Cloudflare Pages (gratis)

1. Crea una cuenta gratuita en <https://dash.cloudflare.com> (no pide tarjeta).
2. **Comprar el dominio**: *Domain Registration → Register Domains*, busca `celyn.dev` y cómpralo (se cobra a precio de costo, ~12 USD/año; es el único gasto). Si prefieres otro registrador, añade el dominio en *Websites → Add a site* (plan Free) y cambia los nameservers.
3. **Crear el proyecto**: *Workers & Pages → Create → Pages → Connect to Git*, elige el repositorio `CelizD/Celyn` (te pedirá instalar la app de Cloudflare en GitHub, solo para ese repo).
4. **Ajustes de compilación**:
   - Production branch: la rama que publiques (p. ej. `main`).
   - Framework preset: *None*.
   - Build command: *(vacío)*.
   - Build output directory: `site`.
5. *Save and Deploy*. En un minuto tendrás `https://<proyecto>.pages.dev`; ábrelo y revisa las 3 páginas.
6. **Dominio propio**: en el proyecto → *Custom domains → Set up a domain* → `celyn.dev` (y `www.celyn.dev` si quieres). Si el dominio está en Cloudflare, crea los DNS solo; el certificado HTTPS tarda unos minutos.
7. (Opcional) En *Rules → Redirect Rules*, redirige `www.celyn.dev` a `celyn.dev`.

Cada `git push` a la rama de producción vuelve a publicar la web. Las ramas y PR obtienen una vista previa en su propia URL.

### Alternativa sin Git

*Workers & Pages → Create → Pages → Upload assets*: arrastra la carpeta `site/` (o `npx wrangler pages deploy site --project-name celyn`, tras `npx wrangler login`).

## Después de publicar

- En `config.js`, `buy` con el enlace de pago de Stripe (Payment Link) cuando lo tengas; `version` con la versión del último release.
- Revisa que `https://celyn.dev/descargar.html` descarga el instalador de la última Release.
- Si algún día el repositorio pasa a privado, los enlaces de descarga y el auto-update de GitHub dejarán de funcionar: hay que mover los instaladores a otro sitio público antes de hacerlo.
