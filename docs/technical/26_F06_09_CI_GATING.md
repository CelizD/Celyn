# F06.09 — CI obligatorio multiplataforma y publicación bloqueada (AT-09)

**Estado:** candidato, pendiente de CI y revisión; **no se declara cierre de AT-09**: la evidencia de fallo deliberado por plataforma y de publicación bloqueada aún no se ha ejecutado. Base: main tras PR #16. Cubre GOV-001 y ADR-013.

## Situación de partida (verificada en main)
- Los workflows ya no contienen `continue-on-error` (se retiró en bloques anteriores) y la prueba de escritorio (`e2e:desktop`) ya corre en Linux (con `xvfb`), Windows y macOS.
- Pendiente: `release.yml` se disparaba con una etiqueta y construía y publicaba sin comprobar el CI de ese commit; el flujo entero tenía `contents: write` y `ci.yml` no declaraba permisos.

## Cambios
1. **Publicación bloqueada por el CI.** `ci.yml` se puede invocar (`workflow_call`) y `release.yml` lo llama en un trabajo `ci`; `build` declara `needs: ci`. Si cualquier trabajo del CI falla (incluidos escritorio en las tres plataformas y cadena de suministro), `build` no se ejecuta y no se construye ni se adjunta nada. Aplica también a `workflow_dispatch`.
2. **Mínimo privilegio.** `ci.yml` y `release.yml` declaran `permissions: contents: read` en el nivel superior; `contents: write` solo en el trabajo `build`, que es el que adjunta los instaladores.
3. **Guarda automática** (`scripts/ci-policy.mjs`, paso del trabajo `supply-chain`): falla si reaparece `continue-on-error` (salvo `false`), `|| true`, `|| exit 0` o `set +e`; si faltan los trabajos `check`, `portable` o `supply-chain`; si `portable` pierde Windows o macOS o la prueba de escritorio, o `check` la suya; si `release.yml` deja de invocar el CI o `build` de depender de él; o si se concede escritura fuera de `build`. Es una comprobación textual, no un analizador YAML.

## Verificación local
- `npm run test:scripts`: 16 pruebas aprobadas; incluyen 11 mutaciones sobre los workflows reales (cada tipo de incumplimiento es detectado), falsos positivos descartados (comentarios y `continue-on-error: false`) y la variante `needs: [ci]`.
- `actionlint` 1.7.12 sin avisos en `ci.yml` y `release.yml`.
- No se ha podido ejecutar localmente `release.yml`: la llamada `uses: ./.github/workflows/ci.yml` se valida de forma sintáctica, no en un runner.

## Evidencia pendiente para cerrar AT-09
- Rama desechable con un fallo deliberado en la prueba de escritorio: comprobar que el CI queda rojo en Linux, Windows y macOS, con las URL de las ejecuciones.
- Ejecución de `release.yml` (por `workflow_dispatch` en una rama, que no publica) con el CI roto: comprobar que `build` no se ejecuta.
- Ejecución con el CI verde: comprobar que `build` sí se ejecuta (y que la llamada al flujo reutilizable funciona en este repositorio con hashes SHA-256).

## Límites y riesgos residuales
- Un push de etiqueta dispara el CI dos veces (el propio de `push` y el invocado por la publicación); es redundante, no incorrecto.
- Que un fallo del CI **impida fusionar** depende de las reglas de protección de `main` (06.01, pendiente) y de marcar los trabajos como comprobaciones requeridas; este bloque solo protege la **publicación**.
- La guarda es textual: un cambio estructural poco habitual (anclas YAML, matrices dinámicas) podría eludirla o dar un falso positivo.
- Las acciones de terceros están fijadas por hash de commit (con la etiqueta como comentario) y `ci-policy` falla si alguna vuelve a una etiqueta. Actualizarlas es manual: resolver la etiqueta nueva a su commit y revisar el cambio. Queda sin verificar por hash el Semgrep que se instala con pip.
- Windows y macOS no ejecutan los E2E de navegador (solo Linux), solo pruebas unitarias, compilación y la prueba de escritorio.
