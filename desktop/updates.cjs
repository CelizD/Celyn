// Política de actualizaciones (F06.10 / SEC-004). Lógica pura e inyectable para poder probarla sin Electron.
// Reglas:
//  - Nunca se descarga ni se instala nada sin que la persona lo acepte (sin autoDownload ni instalación al cerrar).
//  - Nunca se ofrece una versión igual o anterior a la instalada ni prelanzamientos.
//  - Una compilación local sin etiqueta (versión base 0.0.1) no se actualiza sola: su código puede ser más nuevo que cualquier release.
//  - Mientras los instaladores no estén firmados, electron-updater solo valida el sha512 de la misma release de GitHub (doc 27).
"use strict";

/** Versión base que tienen las compilaciones locales: la versión real sale de la etiqueta al publicar. */
const LOCAL_BUILD_VERSION = "0.0.1";

const parse = (v) => { const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(String(v ?? "").trim()); return m ? { core: [+m[1], +m[2], +m[3]], pre: m[4] ?? "" } : null; };
/** true solo si `candidate` es una versión estable estrictamente mayor que `current`. */
function isNewerStable(candidate, current) {
  const a = parse(candidate), b = parse(current);
  if (!a || !b || a.pre) return false;
  for (let i = 0; i < 3; i++) if (a.core[i] !== b.core[i]) return a.core[i] > b.core[i];
  return false;
}

/** Devuelve el motivo por el que no se deben buscar actualizaciones, o null si se puede. */
function disabledReason({ packaged, noUpdate, version }) {
  if (!packaged) return "Solo en la app instalada";
  if (noUpdate) return "Actualizaciones desactivadas por CELYN_NO_UPDATE";
  if (!parse(version)) return "Versión instalada no reconocida";
  if (version === LOCAL_BUILD_VERSION) return "Compilación local sin versión: no se actualiza sola";
  return null;
}

/**
 * Conecta la política al actualizador. `ask(opts)` muestra un diálogo y devuelve el índice del botón; `log(msg)` registra.
 * Devuelve { check() } (comprobación manual o periódica).
 */
function setupUpdates({ updater, ask, log = () => {}, version }) {
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.allowDowngrade = false;
  updater.allowPrerelease = false;
  let busy = false;
  updater.on("error", (e) => log("actualización: " + (e && e.message)));
  updater.on("update-available", async (info) => {
    if (busy) return;
    if (!info || !isNewerStable(info.version, version)) { log(`se ignora ${info && info.version}: no es más nueva que ${version}`); return; }
    busy = true;
    try {
      const r = await ask({ message: `Celyn ${info.version} está disponible (tienes ${version}).`, detail: "¿Descargarla ahora? No se instalará hasta que lo confirmes.", buttons: ["Descargar", "Ahora no"] });
      if (r === 0) await updater.downloadUpdate();
    } catch (e) { log("descarga: " + (e && e.message)); } finally { busy = false; }
  });
  updater.on("update-downloaded", async (info) => {
    if (!info || !isNewerStable(info.version, version)) return;
    const r = await ask({ message: `Celyn ${info.version} está lista para instalarse.`, detail: "Tus terminales y paneles se conservan. Solo se instala si eliges reiniciar; cerrar Celyn no la instala.", buttons: ["Reiniciar e instalar", "Más tarde"] });
    if (r === 0) updater.quitAndInstall();
  });
  return { check: () => updater.checkForUpdates() };
}

module.exports = { LOCAL_BUILD_VERSION, isNewerStable, disabledReason, setupUpdates };
