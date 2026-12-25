// Casos que las reglas DEBEN detectar (prueba positiva). Este archivo no forma parte de la aplicación.
import crypto from "node:crypto";
declare const el: any, res: any, spawn: any, user: string;
eval("1+1");                                              // ruleid: celyn-no-eval
const f = new Function("return 1");                       // ruleid: celyn-no-eval
const o = { rejectUnauthorized: false };                  // ruleid: celyn-tls-verification-disabled
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";           // ruleid: celyn-tls-verification-disabled
crypto.createHash("md5");                                 // ruleid: celyn-weak-hash
crypto.createHash("sha1");                                // ruleid: celyn-weak-hash
res.setHeader("access-control-allow-origin", "*");        // ruleid: celyn-cors-wildcard
const w = { webPreferences: { nodeIntegration: true } };  // ruleid: celyn-electron-insecure-webprefs
const w2 = { sandbox: false };                            // ruleid: celyn-electron-insecure-webprefs
spawn("ls " + user, { shell: true });                     // ruleid: celyn-spawn-shell-true
el.innerHTML = user;                                      // ruleid: celyn-innerhtml-dynamic
