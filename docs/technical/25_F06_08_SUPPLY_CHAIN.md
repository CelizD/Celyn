# F06.08 — Cadena de suministro: SCA, secretos, SAST y SBOM (AT-08)

**Estado:** candidato, pendiente de CI y revisión; no se declara cierre de AT-08. Base: main tras PR #14. Cubre SEC-009 y ADR-014.

## Qué se añade
Un trabajo de CI `supply-chain` (Linux) con cuatro puertas independientes; todas se ejecutan aunque otra falle y las evidencias se publican como artefacto `supply-chain`.

| Puerta | Script | Bloquea cuando | Falla cerrado ante |
|---|---|---|---|
| SCA | `scripts/audit-gate.mjs` | `npm audit` (raíz y escritorio, **incluidas devDependencies**: Electron y el empaquetado se distribuyen) halla una vulnerabilidad alta o crítica sin excepción válida y vigente | npm audit sin respuesta, con error o malformado |
| Secretos | `scripts/secret-scan.mjs` | Un archivo versionado coincide con un patrón de alta señal (claves privadas, tokens de GitHub/GitLab/npm/Slack/Stripe/Anthropic/OpenAI/Google, claves AWS, URLs con contraseña) y no está en `security/secret-scan-allow.json` | `git ls-files` falla |
| SAST | `scripts/sast-check.mjs` | Cualquier hallazgo `ERROR` de `security/semgrep-rules.yml` en el código real, o error de configuración | Config inválida o semgrep ausente; además **autoprueba**: cada regla debe detectar su caso positivo en `security/semgrep-tests` |
| SBOM | `scripts/sbom.mjs` | `npm sbom` no produce un CycloneDX válido con componentes | Salida no interpretable |

Política de excepciones SCA (`security/audit-exceptions.json`, hoy vacío): cada excepción exige `package`, `advisory`, `severity`, `justification`, `owner` y `expires` (AAAA-MM-DD). Una excepción caducada, incompleta o con fecha inválida no cubre nada y se informa. Cubre solo ese paquete y esa alerta. Los riesgos críticos no son exceptuables según el acta (doc 15): la política de aprobación de excepciones queda a decisión del propietario; la puerta solo comprueba que exista un registro válido.

Reglas SAST (8; 6 `ERROR` y 2 `WARNING`): sin `eval`/`new Function`, sin TLS desactivado, sin MD5/SHA-1, sin `Math.random` en archivos de credenciales, sin CORS `*`, sin ajustes inseguros de Electron, y avisos de `shell:true` e `innerHTML` dinámico.

## Evidencia local (12-12-2026)
- SCA: raíz 0 vulnerabilidades; escritorio 11 moderadas (0 altas, 0 críticas). Sin bloqueos.
- Secretos: 181 archivos versionados, 10 coincidencias, todas datos ficticios de pruebas (verificadas una a una) y declaradas con motivo en la lista de permitidos.
- SAST: 0 hallazgos `ERROR`; 90 avisos `innerHTML` dinámico y 1 `shell:true`, **sin triar**. Autoprueba 8/8. Prueba de bloqueo: al inyectar `Math.random()` en `security.ts` la puerta falló (código 1); se restauró el archivo.
- SBOM: raíz 109 componentes, escritorio 290 (CycloneDX 1.5) con SHA-256.
- `npm run test:scripts`: 10 pruebas (excepciones válidas/caducadas/incompletas, falla cerrado, cadenas heredadas, patrones de secretos con falsos positivos, lista de permitidos, validación de SBOM).
- Durante el desarrollo, un YAML inválido de Semgrep produjo «0 hallazgos» sin error visible; la autoprueba y el código de salida distinto de cero ante configuración inválida (7) existen para que eso no vuelva a pasar en silencio.

## Moderadas de escritorio (sin excepción: no bloquean)
11 paquetes del empaquetado (`electron-builder`, `app-builder-lib`, `dmg-builder`, `@electron/asar`, `@electron/universal`, `electron-builder-squirrel-windows`, `electron-winstaller`, `rimraf`, `temp`, `glob`, `minimatch`). Avisos reales: `glob` (patrón `ignore` absoluto omitido) y `minimatch` (denegación de servicio por patrones). Son herramientas de compilación, no código en ejecución del usuario. La corrección que propone npm es `electron-builder@24.13.3` (degradación mayor), no aplicada por compatibilidad; ver doc 23.

### Evaluación de bajar electron-builder (2026-12-13): descartada
- **Bajar a 24.13.3** (lo que sugiere `npm audit fix --force`): probado en una carpeta aparte; el escritorio pasa de 11 moderadas a **16 vulnerabilidades (8 moderadas, 7 altas, 1 crítica)** por `tar` y otras. Es peor, no mejor: npm propone el cambio mayor solo porque esa versión es anterior a la que arrastra `glob`/`minimatch` afectados.
- **Subir**: 26.18.0 es la última publicada (`dist-tags.latest`); no hay versión más nueva que corrija la cadena.
- **Forzar `overrides` a `glob@15` y `minimatch@11`** (las únicas versiones sin aviso): se instalan, pero cambian de versión mayor para consumidores diseñados para `glob@7`/`minimatch@3-10` y el árbol resultante dejó **1 vulnerabilidad alta nueva (`tar`)** en la prueba. No se adopta sin una prueba de empaquetado real en los 3 sistemas, y ese riesgo no compensa un aviso moderado.
- **Riesgo real:** `npm audit --omit=dev` del escritorio da **0**; los paquetes afectados solo existen al empaquetar (en la máquina del desarrollador o del CI), procesan nuestros propios archivos y patrones, y no van en el instalador. Sin cambios de dependencias; se mantiene el aviso sin excepción para que reaparezca si hay una versión corregida.
- **Revisar** cuando salga una versión de `electron-builder` que dependa de `@electron/asar` y `@electron/universal` con `glob`/`minimatch` corregidos.

## Límites y riesgos residuales
- **No se usa CodeQL.** Aunque el repositorio es público, el CI usa un checkout manual SHA-256 y no pude verificar la compatibilidad de CodeQL con ese formato ni probarlo aquí. Las reglas locales son específicas y deterministas, pero **no sustituyen** un análisis semántico completo. Queda como candidata.
- Los 90 avisos `innerHTML` dinámico: triados en el doc 31 (hallazgos corregidos; sin afirmar ausencia de XSS).
- El escáner de secretos solo examina el árbol actual, no el historial de git, y usa patrones de alta señal sin entropía: puede no detectar secretos sin formato conocido. La lista de permitidos es por archivo y tipo: un secreto real del mismo tipo en un archivo permitido pasaría; revisar cada alta de la lista.
- El SBOM describe el árbol de dependencias bloqueado (`package-lock.json`), no el contenido del instalador final ni su procedencia. Falta integrarlo en `release.yml`, firmarlo y adjuntarlo a la release (doc 07).
- Semgrep se instala desde PyPI con versión fijada (1.189.0) pero sin verificación de hash: la herramienta misma es parte de la cadena de suministro.
- `npm audit` depende de la base de datos de npm en el momento de la ejecución: un resultado limpio hoy no garantiza que lo siga estando. Un fallo de red hace fallar la puerta (fail-closed), lo que puede causar rojos ajenos al código.
- El trabajo `supply-chain` solo bloquea fusiones si se configura como comprobación requerida en las reglas de `main` (06.01, pendiente).
