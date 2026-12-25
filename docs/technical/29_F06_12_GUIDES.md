# F06.12 — Guías actualizadas (AT-12)

**Estado:** candidato, pendiente de CI y revisión. **No se declara cierre de AT-12**: la comprobación automática cubre enlaces, CLI, variables y etiquetas, pero la revisión contra el **instalador empaquetado** (capturas, flujos reales) no se ha hecho. Base: main tras PR #19.

## Qué se comprueba (scripts/docs-check.mjs, paso del trabajo `supply-chain`)
Sobre `README.md`, `docs/guia.md`, `site/*.html` y `site/README.md`:
1. enlaces y imágenes locales existen, y las anclas de Markdown apuntan a un encabezado real; ningún enlace al repositorio con el nombre antiguo (`CelizD/Kern`);
2. cada `kern <subcomando>` citado existe en el CLI, y cada subcomando del CLI está documentado en el README;
3. cada variable `KERN_*`/`CELYN_*` citada existe en el código;
4. cada etiqueta de la paleta citada con «…» en README y guía aparece en el código de la interfaz (se exceptúan dos etiquetas del sistema operativo);
5. la guía no usa «Kern» como nombre del producto y la versión mostrada en la web coincide con `site/config.js`.
`scripts/docs-check.test.mjs` prueba cada tipo de fallo con mutaciones y que las guías reales pasan.

## Contradicciones encontradas y corregidas
- `docs/guia.md` indicaba abrir el móvil con `KERN_HOST=0.0.0.0 KERN_TOKEN=… kern` y una etiqueta «Abrir Kern en el móvil»: contradecía el README y el código (exigen TLS e invitación de un solo uso; la etiqueta real es «Abrir Celyn en el móvil (código QR)»). Reescrito.
- La guía usaba «Kern» como nombre del producto (4 veces).
- README decía que «Reemplazar no se puede deshacer»; la interfaz tiene **Deshacer** (`/api/replace/undo`). Corregido.
- README describía la publicación con `git tag v0.1.0` y solo `.exe`/`.blockmap`/`latest.yml`; no reflejaba el CI previo, `SHA256SUMS`, el manifiesto ni la atestación (06.09/06.10). Actualizado, aclarando que la atestación no es firma de código.
- `kern hooks` no estaba documentado.
- `site/descargar.html` mostraba v0.1.0 (la publicada es 0.1.1).

## Límites
- No se comprueban enlaces **externos** (el entorno no tiene red abierta) ni la redacción: un texto puede ser inexacto sin que ninguna regla lo vea.
- Las etiquetas se buscan como subcadena en el código: detectan etiquetas inexistentes, no etiquetas mal asociadas a su función.
- Las capturas de `docs/img` no se regeneran ni se comparan con la interfaz actual (marca antigua posible).
- Pendiente para AT-12: instalar el paquete y recorrer la guía de 5 minutos en cada sistema operativo.
