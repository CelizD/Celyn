# F06.10 — Firma, integridad y actualizaciones (AT-10)

**Estado:** candidato, pendiente de CI y revisión. **AT-10 NO se puede cerrar**: la firma de código (Windows Authenticode, Apple Developer ID + notarización) exige certificados y cuentas del propietario que no existen. Este bloque entrega lo verificable sin ellos y deja explícito lo que falta. Cubre SEC-004, ADR-015 y ADR-017 de forma parcial.

## Qué se implementa
1. **Manifiesto de integridad** (`scripts/release-integrity.mjs`, `make` / `verify`). Genera `SHA256SUMS` y `release-manifest.json` (versión, commit, nombre/hash/tamaño por archivo) sobre los instaladores, blockmaps y `latest*.yml`. `verify` rechaza: archivo alterado (hash o tamaño), ausente, no listado, enlace simbólico, nombre con ruta insegura (`..`, absoluta, `\`), entradas duplicadas o malformadas, discrepancia entre `SHA256SUMS` y manifiesto, y versión/commit distintos de los esperados.
2. **Publicación en tres etapas** (`release.yml`): `ci` → `build` (solo lectura; sube los artefactos) → `publish` (reúne artefactos, genera y **verifica** el manifiesto, emite **atestación de procedencia SLSA** con `actions/attest@v4` y, solo con tag, adjunta todo a la release). La escritura (`contents`, `id-token`, `attestations`, `artifact-metadata`) queda solo en `publish`; `build`, que ejecuta código de dependencias, ya no puede escribir.
3. **Destino de actualizaciones corregido**: `desktop/package.json` (`build.publish` y `repository.url`) apuntaba a `CelizD/Kern` (nombre antiguo); ahora `CelizD/Celyn`. `scripts/desktop-config.test.mjs` lo fija.
4. **Guarda de CI** (`scripts/ci-policy.mjs`) ampliada: `publish` debe depender de `build`, verificar integridad, atestar y ser el único con escritura.

## Verificación local
- `npm run test:scripts`: 28 pruebas (8 de integridad —válido aceptado, alterado/incompleto/incoherente rechazado—, 3 de configuración de escritorio y mutaciones de política para la nueva estructura).
- `actionlint` sin avisos.
- Primera ejecución real: la etiqueta `v0.2.0-rc1` pasó por `download-artifact` con `merge-multiple`, la atestación (`actions/attest`) y el adjuntado a la release sin errores; la atestación del instalador existe. Falta verificarla desde una máquina externa (`gh attestation verify`).

## Qué NO se logra (límites honestos)
- **No hay firma de código.** `CSC_IDENTITY_AUTO_DISCOVERY: "false"` se mantiene. Windows (SmartScreen) y macOS (Gatekeeper) seguirán avisando de «desarrollador no verificado»; macOS sin firma/notarización no permite autoactualización.
- El manifiesto y la atestación prueban **integridad y procedencia** (qué workflow y commit construyó los archivos), no la identidad de un editor. Quien controle el repositorio o el workflow puede producir atestaciones válidas.
- `electron-updater` con builds sin firmar solo valida el `sha512` de `latest*.yml` de la **misma** release de GitHub: no detecta un atacante que pueda editar la release. Los instaladores hoy no verifican `SHA256SUMS` ni la atestación por sí solos; la verificación es manual (`node scripts/release-integrity.mjs verify`, `gh attestation verify`).
- ~~`autoDownload`/`autoInstallOnAppQuit` activos~~ **Resuelto (12-12-2026, aprobado por el propietario):** ahora ambos están desactivados; Celyn pregunta antes de descargar y antes de instalar, cerrar la app no instala, no se ofrecen versiones iguales/anteriores/prelanzamientos y las compilaciones locales (`0.0.1`) no se actualizan solas (`desktop/updates.cjs`, `scripts/updates.test.mjs`). Motivo: una compilación local `0.0.1` recibió la oferta de «actualizar» a la release v0.1.1, más vieja en código. Sigue sin haber firma: la validación sigue siendo el `sha512` de la misma release.
- Las acciones de terceros siguen con etiquetas mutables, no hashes de commit.

## Pendiente para cerrar AT-10 (requiere propietario)
- Certificado de firma de Windows y Apple Developer ID con notarización; secretos `CSC_LINK`, `CSC_KEY_PASSWORD` y credenciales de Apple en el repositorio; quitar `CSC_IDENTITY_AUTO_DISCOVERY: "false"`.
- Prueba AT-10 real: instalador firmado aceptado y alterado rechazado por el sistema operativo.
- Primera ejecución de `release.yml` con tag de prueba y `gh attestation verify` sobre un instalador descargado.
- Mientras no exista firma: mantener la beta como «sin firmar» claramente etiquetada y no aprobar producción (doc 07).

## Candidatas (prelanzamientos)
Una etiqueta con guion (`v0.2.0-rc1`) se publica como **prerelease** (`release.yml`, guardado por `ci-policy`): no es la «última» release, de modo que las instalaciones antiguas (v0.1.1, que descargan e instalan solas) no reciben un candidato sin firmar, y las nuevas tampoco ofrecen prelanzamientos (`allowPrerelease = false`, doc 27). Los instaladores de un candidato salen **sin firmar**.
