import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { execSync, execFileSync, spawn } from "node:child_process";
import https from "node:https";
import path from "node:path";
import zlib from "node:zlib";
import os from "node:os";
import http from "node:http";
import { createRequire } from "node:module";
import { ROOT, startDaemon, openApp, tempRepo, waitTerm, termText } from "./helpers.mjs";

let d;
before(async () => { d = await startDaemon({ port: 7810 }); });
after(() => d?.stop());

async function withApp(fn) {
  const app = await openApp(d.url);
  try { await fn(app); assert.deepEqual(app.errors, [], "errores de página"); }
  finally { await app.browser.close(); }
}

test("terminal real: Ctrl+K funciona con la terminal enfocada y la sesión sobrevive a recargar", async () => {
  await withApp(async ({ page, act }) => {
    assert.equal(await page.locator("#empty").isVisible(), true, "bienvenida visible con el lienzo vacío");
    await act("Nueva terminal");
    await page.waitForSelector(".xterm");
    assert.equal(await page.locator("#empty").isVisible(), false, "la bienvenida se oculta al crear un panel");
    await page.waitForTimeout(800);
    await page.keyboard.type("echo KERN-$((6*7))\n");
    await waitTerm(page, /KERN-42/);
    // regresión: xterm se comía Ctrl+K
    await page.keyboard.press("Control+k");
    await page.waitForSelector("#palette:not([hidden])");
    await page.keyboard.press("Escape");
    await page.reload();
    await page.waitForSelector(".xterm");
    await waitTerm(page, /KERN-42/);
  });
});

test("cambiar de layout no mata la terminal (mismo PID)", async () => {
  await withApp(async ({ page, act, answers }) => {
    await act("Nueva terminal");
    await page.waitForSelector(".xterm");
    await page.waitForTimeout(800);
    await page.keyboard.type("echo PID=$$\n");
    await waitTerm(page, /PID=\d+/);
    const pid = (await termText(page)).match(/PID=(\d+)/g).pop();
    const orig = await page.evaluate(() => localStorage.getItem("kern.layout"));
    await page.waitForTimeout(500); // deja que se guarde el layout original
    answers.push("otro");
    await act("Guardar layout como");
    await act("Cargar layout: " + orig);
    await page.waitForSelector(".xterm");
    await page.waitForTimeout(1000);
    await page.waitForFunction(() => document.activeElement?.closest(".xterm") !== null, null, { timeout: 5000 }); // el foco vuelve a la terminal
    await page.keyboard.type("echo PID=$$\n");
    await page.waitForFunction((p) => [...document.querySelectorAll(".xterm-rows")].map((e) => e.innerText).join("").split(p).length > 2, pid);
  });
});

test("zonas: al mover la zona se mueven sus paneles y al colapsar se ocultan", async () => {
  await withApp(async ({ page }) => {
    await page.evaluate(() => {
      const k = window.kern;
      k.newPanel("zone", {}, "backend");
      const [z] = [...k.panels.values()]; Object.assign(z.state, { x: 0, y: 0, w: 700, h: 500 }); z.layout();
      k.newPanel("notes"); const n = [...k.panels.values()][1]; Object.assign(n.state, { x: 100, y: 100 }); n.layout();
    });
    const x0 = await page.evaluate(() => [...window.kern.panels.values()][1].state.x);
    const bar = await page.locator(".panel.zone .panel-title").boundingBox();
    await page.mouse.move(bar.x + 60, bar.y + 10); await page.mouse.down();
    await page.mouse.move(bar.x + 160, bar.y + 50, { steps: 5 }); await page.mouse.up();
    assert.equal(await page.evaluate(() => [...window.kern.panels.values()][1].state.x), x0 + 100);
    await page.locator(".panel.zone .collapse").click();
    assert.equal(await page.evaluate(() => getComputedStyle([...window.kern.panels.values()][1].el).display), "none");
  });
});

test("snapshots y macros", async () => {
  await withApp(async ({ page, act, answers, panels }) => {
    await act("Nueva nota");
    answers.push("s1"); await act("Guardar snapshot");
    await act("Nueva nota");
    assert.equal(await panels(), 2);
    await act("Snapshot: s1");
    await page.waitForTimeout(400);
    assert.equal(await panels(), 1, "el snapshot quita el panel extra");
    answers.push("m1"); await act("Macro: grabar");
    await act("Nueva nota"); await act("Nuevo cliente HTTP");
    await act("Macro: detener");
    const antes = await panels();
    await act("Macro: ejecutar m1");
    await page.waitForFunction((n) => document.querySelectorAll(".panel").length === n + 2, antes, { timeout: 8000 });
  });
});

test("agente: worktree aislado, diff por bloques (aprobar/rechazar) y replay", async () => {
  const repo = tempRepo();
  await withApp(async ({ page }) => {
    const r = await (await fetch(d.url + "/api/agents", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "e2eag", repo, prompt: "x", command: "sed -i '1s/.*/CAMBIO1/;12s/.*/CAMBIO12/' f.txt; echo 'Proceed? (y/n)'; read x" }),
    })).json();
    assert.ok(r.worktree, r.error);
    await page.evaluate((r) => window.kern.newPanel("agent", { agentId: r.id, name: r.name, role: r.role, repo: r.repo, worktree: r.worktree }, r.name), r);
    await page.waitForFunction(() => document.querySelector(".ag-status")?.textContent.includes("Esperando tu permiso"), null, { timeout: 15000 });
    const row = page.locator("#sb-scroll .sb-item", { has: page.locator(".sb-state") });
    assert.equal(await row.locator(".sb-state").innerText(), "Esperando tu permiso");
    assert.equal(await page.locator(".panel .name").first().innerText(), r.name, "el título no lleva el estado");
    if (process.env.CELYN_SHOTS) await page.screenshot({ path: `${process.env.CELYN_SHOTS}/estado.png` });
    await page.click(".ag-term .xterm"); await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelector(".sb-state")?.textContent === "Terminado", null, { timeout: 8000 });
    await page.click("button[data-v=diff]");
    await page.waitForSelector(".ag-diff button[data-act]");
    assert.equal(await page.locator(".ag-diff button[data-act]").count(), 4, "2 bloques × (aprobar, rechazar)");
    await page.locator(".ag-diff button[data-act]").nth(0).click();           // aprobar bloque 1
    await page.waitForFunction(() => document.querySelectorAll(".ag-diff button[data-act]").length === 2);
    await page.locator(".ag-diff button[data-act]").nth(1).click();           // rechazar bloque 2
    await page.waitForFunction(() => document.querySelectorAll(".ag-diff button[data-act]").length === 0);
    const wt = fs.readFileSync(r.worktree + "/f.txt", "utf8").split("\n");
    assert.equal(wt[0], "CAMBIO1");
    assert.equal(wt[11], "l12", "el bloque rechazado se revierte");
    assert.equal(fs.readFileSync(repo + "/f.txt", "utf8").split("\n")[0], "l1", "el repo original no se toca");
    await page.click("button[data-v=replay]");
    await page.waitForFunction(() => Number(document.querySelector(".rp-seek")?.max) > 0);
  });
});

test("HTTP, SQL y layouts como código vía CLI", async () => {
  const j = (p, b) => fetch(d.url + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json());
  assert.equal((await j("/api/http", { url: d.url + "/api/info" })).status, 200);
  const db = d.home + "/t.db";
  await j("/api/sql", { db, query: "create table a(x int, y text)" });
  await j("/api/sql", { db, query: "insert into a values (1,'uno')" });
  assert.deepEqual((await j("/api/sql", { db, query: "select * from a" })).rows, [{ x: 1, y: "uno" }]);
  const r = await j("/api/layout-code", { name: "code", format: "yaml", text: "panels:\n  - { type: notes, title: n }\n  - { type: http, title: h }\n" });
  assert.equal(r.panels, 2);
  assert.equal((await (await fetch(d.url + "/api/layout/code")).json()).panels.length, 2);
});

test("seguridad: TLS obligatorio, invitación LAN y origen exacto", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "kern-tls-"));
  const cert = path.join(home, "cert.pem"), key = path.join(home, "key.pem");
  const token = "token-regresion-0123456789", port = 7898;
  const env = { ...process.env, KERN_HOME: home, KERN_HOST: "0.0.0.0", KERN_PORT: String(port), KERN_TOKEN: token, KERN_TLS_HOST: "celyn.test", KERN_TLS_CERT: "", KERN_TLS_KEY: "" };
  const args = ["--import", "tsx", path.join(ROOT, "packages/daemon/src/index.ts")];
  let child;
  try {
    const denied = spawn(process.execPath, args, { cwd: ROOT, env, stdio: "ignore" });
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { denied.kill(); reject(new Error("daemon sin TLS no terminó")); }, 8000);
      denied.once("exit", code => { clearTimeout(timeout); try { assert.ok(typeof code === "number" && code !== 0); resolve(); } catch (e) { reject(e); } });
    });
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=celyn.test", "-addext", "subjectAltName=DNS:celyn.test", "-keyout", key, "-out", cert], { stdio: "ignore" });
    child = spawn(process.execPath, args, { cwd: ROOT, env: { ...env, KERN_TLS_CERT: cert, KERN_TLS_KEY: key }, stdio: "ignore" });
    const request = (pathname, method = "GET", headers = {}) => new Promise((resolve, reject) => {
      const r = https.request({ host: "127.0.0.1", port, servername: "celyn.test", ca: fs.readFileSync(cert), path: pathname, method, headers: { host: "celyn.test:" + port, ...headers } }, res => {
        const body = []; res.on("data", c => body.push(c)); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(body).toString() }));
      });
      r.on("error", reject); r.setTimeout(5000, () => r.destroy()); r.end();
    });
    const headers = { authorization: "Bearer " + token };
    let ready = false;
    for (let i = 0; i < 80; i++) { try { ready = (await request("/api/info", "GET", headers)).status === 200; if (ready) break; } catch {} await new Promise(r => setTimeout(r, 250)); }
    assert.ok(ready, "daemon HTTPS con certificado validado");
    assert.equal((await request("/api/info", "GET", { ...headers, host: "evil.test:" + port })).status, 403);
    assert.equal((await request("/api/lan", "POST", { ...headers, origin: "http://celyn.test:" + port })).status, 403);
    assert.equal((await request("/api/lan", "POST", { ...headers, origin: "https://evil.test:" + port })).status, 403);
    assert.equal((await request("/api/lan", "POST")).status, 401);
    const meta = JSON.parse((await request("/api/lan", "GET", headers)).body);
    assert.deepEqual(meta.urls, ["https://celyn.test:" + port + "/"]);
    const issued = JSON.parse((await request("/api/lan", "POST", headers)).body);
    assert.ok(issued.urls[0].startsWith("https://") && issued.urls[0].includes("invite=") && !issued.urls[0].includes(token));
    const invite = new URL(issued.urls[0]).search;
    const first = await request("/" + invite);
    assert.equal(first.status, 302);
    assert.equal(first.headers.location, "/");
    const cookie = first.headers["set-cookie"][0];
    assert.ok(cookie.includes("Secure") && cookie.includes("HttpOnly") && !cookie.includes(token));
    assert.equal(first.headers["strict-transport-security"], "max-age=31536000");
    assert.equal((await request("/api/info", "GET", { cookie: cookie.split(";")[0] })).status, 200);
    assert.equal((await request("/api/lan", "POST", { cookie: cookie.split(";")[0] })).status, 403);
    assert.equal((await request("/" + invite)).status, 401);
    const WebSocket = (await import("ws")).default;
    const connect = (origin) => new Promise((resolve, reject) => {
      const ws = new WebSocket("wss://127.0.0.1:" + port + "/ws", { servername: "celyn.test", ca: fs.readFileSync(cert), headers: { host: "celyn.test:" + port, cookie: cookie.split(";")[0], origin } });
      ws.once("open", () => { ws.close(); resolve(); }); ws.once("error", reject);
    });
    await connect("https://celyn.test:" + port);
    await assert.rejects(() => connect("http://celyn.test:" + port));

  } finally {
    // Esperar la salida del daemon antes de borrar KERN_HOME (una escritura tardía de la auditoría recreaba archivos: ENOTEMPTY).
    if (child && child.exitCode === null && child.signalCode === null) {
      const done = new Promise((r) => child.once("exit", r));
      child.kill();
      await Promise.race([done, new Promise((r) => setTimeout(r, 5000))]);
      if (child.exitCode === null && child.signalCode === null) { child.kill("SIGKILL"); await done; }
    }
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test("seguridad: con token todo exige autenticación y los secretos no se devuelven", async () => {
  const s = await startDaemon({ port: 7811, token: "tok123" });
  try {
    assert.equal((await fetch(s.url + "/api/layouts")).status, 401);
    assert.equal((await fetch(s.url + "/api/layouts?token=mal")).status, 401);
    const h = { authorization: "Bearer tok123", "content-type": "application/json" };
    assert.equal((await fetch(s.url + "/api/layouts", { headers: h })).status, 200);
    const denied = await fetch(s.url + "/assets/no-existe.js?token=mal", { redirect: "manual" });
    assert.equal(denied.headers.get("set-cookie"), null);
    const login = await fetch(s.url + "/?token=tok123", { redirect: "manual" });
    assert.equal(login.status, 302);
    assert.equal(login.headers.get("location"), "/");
    const cookie = login.headers.get("set-cookie");
    assert.ok(cookie?.includes("HttpOnly") && cookie.includes("Max-Age=28800"));
    assert.ok(!cookie.includes("tok123"), "la cookie no contiene el token maestro");
    assert.equal((await fetch(s.url + "/api/layouts", { headers: { cookie: cookie.split(";")[0] } })).status, 200);
    assert.equal((await fetch(s.url + "/api/layouts", { headers: { cookie: "kern=tok123" } })).status, 401);

    await fetch(s.url + "/api/secrets", { method: "PUT", headers: h, body: JSON.stringify({ key: "linear_key", value: "SECRETO" }) });
    const txt = await (await fetch(s.url + "/api/secrets", { headers: h })).text();
    assert.ok(!txt.includes("SECRETO"));
    assert.deepEqual(JSON.parse(txt).configured, ["linear_key"]);
    const audit = await (await fetch(s.url + "/api/audit", { headers: h })).json();
    assert.ok(audit.events.some((e) => e.event === "auth.fail"));
  } finally { await s.stop(); }
});

test("cuentas: conectar GitHub y GitLab (servidores simulados) y ver PRs/MRs con su CI", async () => {
  const seen = { gitlabToken: "", githubAuth: "" };
  const mock = http.createServer((req, res) => {
    const j = (o) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    const u = req.url;
    if (u.startsWith("/api/v4")) {
      seen.gitlabToken = req.headers["private-token"] ?? "";
      if (u === "/api/v4/user") return j({ username: "dani-gl" });
      if (u.includes("/merge_requests")) return j([{ iid: 5, title: "MR uno", author: { username: "x" }, web_url: "http://x/mr/5", draft: false, sha: "s1" }]);
      if (u.includes("/pipelines?sha=s1")) return j([{ status: "failed" }]);
      if (u.includes("/issues")) return j([{ iid: 2, title: "Issue dos", author: { username: "y" }, web_url: "http://x/i/2", labels: ["bug"] }]);
    } else {
      seen.githubAuth = req.headers.authorization ?? "";
      if (u === "/user") return j({ login: "octo-gh" });
    }
    res.writeHead(404); res.end("{}");
  });
  await new Promise((r) => mock.listen(7820, r));
  const s = await startDaemon({ port: 7812, env: { KERN_GITHUB_API: "http://127.0.0.1:7820", KERN_GITLAB_API: "http://127.0.0.1:7820", GITHUB_TOKEN: "", GITLAB_TOKEN: "" } });
  const put = (key, value) => fetch(s.url + "/api/secrets", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ key, value }) });
  try {
    let c = await (await fetch(s.url + "/api/connections")).json();
    assert.equal(c.gitlab.connected, false);
    await put("gitlab_token", "glpat-test");
    await put("github_token", "ghp-test");
    c = await (await fetch(s.url + "/api/connections")).json();
    assert.equal(c.gitlab.user, "dani-gl"); assert.equal(c.github.user, "octo-gh");
    assert.equal(seen.gitlabToken, "glpat-test"); assert.equal(seen.githubAuth, "Bearer ghp-test");
    const g = await (await fetch(s.url + "/api/gitlab?repo=" + encodeURIComponent("grp/proj"))).json();
    assert.equal(g.prs[0].title, "MR uno"); assert.equal(g.prs[0].ci, "failure"); assert.deepEqual(g.issues[0].labels, ["bug"]);
    // la UI muestra las cuentas conectadas sin revelar tokens
    const app = await openApp(s.url);
    try {
      await app.act("Conectar cuentas");
      await app.page.waitForFunction(() => document.body.innerText.includes("conectado como dani-gl") && document.body.innerText.includes("conectado como octo-gh"));
      assert.ok(!(await app.page.evaluate(() => document.body.innerText)).includes("glpat-test"));
      await app.act("Nuevo panel de GitLab");
      await app.page.fill(".panel:last-child .in", "grp/proj");
      await app.page.keyboard.press("Enter");
      await app.page.waitForFunction(() => document.body.innerText.includes("Merge requests (1)") && document.body.innerText.includes("#5") && !!document.querySelector(".dot.err"));
      assert.deepEqual(app.errors, []);
    } finally { await app.browser.close(); }
  } finally { await s.stop(); mock.close(); }
});

test("estilo: bienvenida con saludo, menú lateral (paneles, crear, ir a) y tema claro/oscuro persistente", async () => {
  await withApp(async ({ page, act, panels }) => {
    assert.match(await page.locator("#greeting").innerText(), /Buen/);
    assert.ok((await page.locator("#empty-chips button").count()) >= 3, "botones rápidos en la bienvenida");
    // la barra lateral es fija: se pliega a una tira de iconos, se recuerda y no se cierra al elegir ni con Esc
    const isOpen = () => page.evaluate(() => document.body.classList.contains("sb-open"));
    assert.equal(await isOpen(), true);
    await page.click("#sb-close"); await page.waitForFunction(() => !document.body.classList.contains("sb-open"));
    await page.reload(); await page.waitForFunction(() => window.kern); assert.equal(await isOpen(), false, "recuerda que estaba plegada");
    assert.ok((await page.locator("#dock-tools button").count()) >= 8);
    await page.click("#menu-btn");
    await page.locator("#sidebar summary", { hasText: "Más herramientas" }).click();
    await page.waitForSelector("body.sb-open #sidebar .sb-grid button");
    await page.locator("#sidebar .sb-grid button", { hasText: "Nota" }).click();
    await page.waitForFunction(() => document.querySelectorAll(".panel").length === 1);
    assert.equal(await isOpen(), true); await page.keyboard.press("Escape"); assert.equal(await isOpen(), true);
    // aparece en "Paneles abiertos"; clic en la lista lo enfoca
    await act("Nuevo cliente HTTP");
    // plegarla mueve el lienzo lo mismo que la barra: los paneles no quedan debajo
    const left = () => page.evaluate(() => document.querySelector(".panel").getBoundingClientRect().left);
    const x0 = await left(); await page.keyboard.press("Control+b"); assert.equal(Math.round(x0 - await left()), 264 - 56);
    await page.keyboard.press("Control+b"); assert.equal(await left(), x0);
    await page.waitForSelector("body.sb-open");
    await page.waitForFunction(() => [...document.querySelectorAll("#sidebar .sb-item .lbl")].some((e) => e.textContent === "http"));
    const labels = await page.locator("#sidebar .sb-item .lbl").allInnerTexts();
    assert.ok(labels.includes("http") && labels.includes("notes"), "lista los paneles abiertos: " + labels.join(","));
    await page.locator("#sidebar .sb-item", { hasText: "notes" }).first().click();
    assert.equal(await page.evaluate(() => document.querySelector(".panel.focused")?.querySelector(".name")?.textContent), "notes");
    // tema: alterna, cambia los colores y persiste tras recargar
    const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const t0 = await page.evaluate(() => document.documentElement.dataset.theme);
    const b0 = await bg();
    await act("Cambiar tema");
    const t1 = await page.evaluate(() => document.documentElement.dataset.theme);
    assert.notEqual(t1, t0); assert.notEqual(await bg(), b0);
    await page.reload(); await page.waitForFunction(() => window.kern);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), t1, "el tema se conserva");
    assert.equal(await panels(), 2);
  });
});

test("archivos, estado del proyecto e historial de terminales", async () => {
  const dir = tempRepo();
  fs.writeFileSync(`${dir}/package.json`, JSON.stringify({ scripts: { test: "node -e \"console.log('TESTS-OK')\"", lint: "node -e \"process.exit(1)\"" } }));
  fs.mkdirSync(`${dir}/src`);
  fs.writeFileSync(`${dir}/src/hola.txt`, "contenido-del-archivo");
  await withApp(async ({ page, act, answers }) => {
    // 1) árbol de archivos: expandir carpeta y doble clic abre el editor
    await act("Nuevo árbol de archivos");
    await page.locator(".panel .root").fill(dir);
    await page.locator(".panel .root").press("Enter");
    await page.waitForSelector(".ft-row[data-path$='src']");
    await page.locator(".ft-row[data-path$='src']").click();
    await page.waitForSelector(".ft-row[data-path$='hola.txt']");
    await page.locator(".ft-row[data-path$='hola.txt']").dblclick();
    await page.waitForFunction(() => [...document.querySelectorAll(".panel .name")].some((e) => e.textContent === "hola.txt"));
    // 2) estado: detecta scripts y marca ok/error
    await act("Nuevo estado del proyecto");
    const st = page.locator(".panel", { has: page.locator(".checks") });
    await st.locator(".cwd").fill(dir);
    await st.locator(".cwd").press("Enter");
    await st.locator(".chk[data-name='test']").waitFor();
    await st.locator(".all").click();
    await st.locator(".chk[data-name='test'][data-state='ok']").waitFor({ timeout: 30000 });
    await st.locator(".chk[data-name='lint'][data-state='fail']").waitFor({ timeout: 30000 });
    // 3) historial: lo escrito en una terminal se encuentra y se exporta
    await act("Nueva terminal");
    await page.waitForSelector(".xterm");
    await page.waitForTimeout(800);
    await page.keyboard.type("echo MARCA-$((20+22))\n");
    await waitTerm(page, /MARCA-42/);
    await page.waitForTimeout(500);
    await act("Historial de terminales");
    const h = page.locator(".panel", { has: page.locator(".sess") });
    await h.locator(".q").fill("MARCA-42");
    await h.locator(".q").press("Enter");
    await h.locator(".hit").first().waitFor();
    const id = await h.locator(".sess option:not([value=''])").first().getAttribute("value");
    const txt = await (await fetch(`${d.url}/api/history/export?id=${id}&format=txt`)).text();
    assert.match(txt, /^\[\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\] .*MARCA-42/m);
  });
});

test("notas en Markdown: formato, vista previa y casillas", async () => {
  await withApp(async ({ page, act }) => {
    await act("Nueva nota");
    const ta = page.locator(".notes-area");
    await ta.fill("");
    await ta.type("hola");
    await ta.selectText();
    await page.locator(".fmt[title='Negrita']").click();
    assert.equal(await ta.inputValue(), "**hola**");
    await ta.press("End");
    await ta.type("\n- [ ] tarea <b>x</b>\n```\ncodigo\n```");
    await page.locator(".md-toggle").click();
    await page.waitForSelector(".md-view strong");
    assert.equal(await page.locator(".md-view strong").innerText(), "hola");
    assert.equal(await page.locator(".md-view b").count(), 0, "el HTML se escapa");
    assert.match(await page.locator(".md-view pre").innerText(), /codigo/);
    await page.locator(".md-view input[type=checkbox]").check();
    await page.locator(".md-toggle").click();
    assert.match(await ta.inputValue(), /- \[x\] tarea/);
  });
});

test("enlaces visuales entre paneles: se dibujan, siguen al panel, persisten y se quitan", async () => {
  await withApp(async ({ page, act }) => {
    await act("Nueva nota");
    await act("Nuevo cliente HTTP");
    const ids = await page.evaluate(() => [...document.querySelectorAll(".panel")].map((p) => p.dataset.id));
    await page.evaluate((id) => document.querySelector(`.panel[data-id="${id}"]`).dispatchEvent(new MouseEvent("mousedown", { bubbles: true })), ids[1]);
    await page.keyboard.press("Control+k");
    await page.keyboard.type("enlazar");
    await page.waitForSelector("#palette-list li");
    await page.locator("#palette-list li", { hasText: /Enlazar: .* ↔ / }).first().click();
    await page.waitForSelector("#links g path");
    const d0 = await page.locator("#links g path").first().getAttribute("d");
    // mover un panel por la barra de título cambia el trazo
    const bar = page.locator(".panel .panel-title").first();
    const bb = await bar.boundingBox();
    await page.mouse.move(bb.x + 60, bb.y + 10); await page.mouse.down(); await page.mouse.move(bb.x + 60, bb.y + 160, { steps: 8 }); await page.mouse.up();
    await page.waitForFunction((d) => document.querySelector("#links g path")?.getAttribute("d") !== d, d0);
    await page.waitForTimeout(700);
    await page.reload(); await page.waitForSelector("#links g path");
    await page.locator("#links g path").nth(1).dispatchEvent("dblclick");
    await page.waitForFunction(() => document.querySelectorAll("#links g").length === 0);
  });
});

test("SQL: Postgres y MySQL por URL (si hay servidores de prueba)", { skip: !process.env.KERN_TEST_PG && !process.env.KERN_TEST_MYSQL }, async () => {
  await withApp(async ({ page, act, answers }) => {
    await act("Nuevo cliente SQL");
    if (process.env.KERN_TEST_MYSQL) {
      // guardar la conexión con nombre: la URL sale del layout y @nombre sigue funcionando
      await page.locator(".panel .db").fill(process.env.KERN_TEST_MYSQL);
      answers.push("mi-base");
      await page.locator(".panel .save").click();
      await page.waitForFunction(() => document.querySelector(".panel .db").value === "@mi-base");
      await page.locator(".panel textarea.q").fill("SELECT 40+2 AS respuesta");
      await page.locator(".panel .go").click();
      await page.waitForFunction(() => /42/.test(document.querySelector(".panel .res")?.innerText ?? ""));
      await page.waitForTimeout(800);
      const layout = await page.evaluate(async () => JSON.stringify(await (await fetch("/api/layout/" + localStorage.getItem("kern.layout"))).json()));
      const pw = new URL(process.env.KERN_TEST_MYSQL).password;
      assert.ok(!layout.includes(pw), "la contraseña no debe estar en el layout");
      assert.deepEqual((await (await fetch(d.url + "/api/secrets")).json()).configured.filter((k) => k.startsWith("db:")), [], "los secretos no se listan");
    }
    for (const [url, q] of [[process.env.KERN_TEST_PG, "SELECT 40+2 AS respuesta"], [process.env.KERN_TEST_MYSQL, "SELECT 40+2 AS respuesta"]]) {
      if (!url) continue;
      await page.locator(".panel .db").fill(url);
      await page.locator(".panel textarea.q").fill(q);
      await page.locator(".panel .go").click();
      await page.waitForFunction(() => /respuesta/.test(document.querySelector(".panel .res")?.innerText ?? "") && /42/.test(document.querySelector(".panel .res").innerText));
      await page.waitForFunction(() => /1 filas/.test(document.querySelector(".panel .st").innerText));
    }
  });
});

test("editor con teclado Vim y Emacs", async () => {
  await withApp(async ({ page, act }) => {
    await act("Nuevo editor");
    await page.waitForSelector(".monaco-editor");
    await act("Teclado del editor: Vim");
    await page.waitForFunction(() => /NORMAL/.test(document.querySelector(".key-status")?.innerText ?? ""));
    await page.locator(".monaco-editor .view-lines").click();
    await page.keyboard.type("ihola vim");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => /hola\s+vim/.test(document.querySelector(".monaco-editor .view-lines")?.innerText ?? ""));
    await page.keyboard.type("0x"); // vim: borra el primer carácter
    await page.waitForFunction(() => /^ola\s+vim/.test(document.querySelector(".monaco-editor .view-lines").innerText) && !/hola/.test(document.querySelector(".monaco-editor .view-lines").innerText));
    await act("Teclado del editor: normal");
    await page.waitForFunction(() => getComputedStyle(document.querySelector(".key-status")).display === "none");
    await act("Teclado del editor: Emacs");
    await page.waitForFunction(() => /Emacs/.test(document.querySelector(".key-status")?.innerText ?? ""));
    await act("Teclado del editor: normal");
  });
});

test("tema automático (sistema) y modo manual", async () => {
  await withApp(async ({ page, act }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await act("Tema automático: seguir al sistema");
    const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
    assert.equal(await theme(), "light");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForFunction(() => document.documentElement.dataset.theme === "dark");
    await act("Tema automático: manual");
    await page.emulateMedia({ colorScheme: "light" });
    await page.waitForTimeout(400);
    assert.equal(await theme(), "dark", "en manual ya no sigue al sistema");
  });
});

test("terminal con pestañas y vista dividida", async () => {
  await withApp(async ({ page, act }) => {
    await act("Nueva terminal");
    await page.waitForSelector(".xterm");
    await page.waitForTimeout(800);
    await page.keyboard.type("echo UNO-$((1+0))\n");
    await waitTerm(page, /UNO-1/);
    await page.locator(".tadd").click();
    await page.waitForFunction(() => document.querySelectorAll(".ttab").length === 2);
    await page.waitForTimeout(900);
    await page.keyboard.type("echo DOS-$((1+1))\n");
    await waitTerm(page, /DOS-2/);
    const visible = () => page.evaluate(() => [...document.querySelectorAll(".xterm-rows")].filter((e) => e.offsetParent).map((e) => e.innerText).join("|"));
    assert.ok(!/UNO-1/.test(await visible()), "la pestaña 2 no muestra la 1");
    await page.locator(".ttab").first().click();
    await page.waitForFunction(() => /UNO-1/.test([...document.querySelectorAll(".xterm-rows")].filter((e) => e.offsetParent).map((e) => e.innerText).join("")));
    await page.locator(".tsplit").click();
    await page.waitForFunction(() => { const v = [...document.querySelectorAll(".xterm-rows")].filter((e) => e.offsetParent).map((e) => e.innerText).join("|"); return /UNO-1/.test(v) && /DOS-2/.test(v); });
  });
});

test("plantillas, exportar e importar layouts", async () => {
  const dir = tempRepo();
  await withApp(async ({ page, act, answers }) => {
    answers.push(dir, "npm run dev");
    await act("Plantilla: Proyecto web");
    await page.waitForFunction(() => document.querySelectorAll(".panel").length === 5);
    await waitTerm(page, /npm run dev/);                       // el comando inicial se ejecutó
    const before = await page.evaluate(() => [...document.querySelectorAll(".panel")].map((p) => p.dataset.id));
    // exportar
    const dl = page.waitForEvent("download");
    await act("Exportar layout a un archivo");
    const file = await (await dl).path();
    const j = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(j.panels.length, 5);
    assert.ok(j.panels.every((p) => !before.includes(p.id)), "el archivo lleva ids nuevos");
    // importar como otro layout: sus terminales no comparten sesión con las originales
    answers.push("copia");
    const fc = page.waitForEvent("filechooser");
    await act("Importar layout desde un archivo");
    await (await fc).setFiles(file);
    await page.waitForFunction(() => localStorage.getItem("kern.layout") === "copia");
    await page.waitForFunction(() => document.querySelectorAll(".panel").length === 5);
    const after = await page.evaluate(() => [...document.querySelectorAll(".panel")].map((p) => p.dataset.id));
    assert.ok(after.every((id) => !before.includes(id)));
  });
});

test("editor: vista previa de Markdown y buscar/reemplazar en el proyecto", async () => {
  const dir = tempRepo();
  fs.writeFileSync(`${dir}/LEEME.md`, "# Titulo\n\nTexto **fuerte** foo\n");
  fs.writeFileSync(`${dir}/codigo.js`, "const a = 1;\nconst foo = 2;\n");
  await withApp(async ({ page, act, answers }) => {
    answers.push(`${dir}/LEEME.md`);
    await act("Abrir archivo en editor");
    await page.waitForSelector(".md-edit-toggle", { state: "visible" });
    await page.locator(".md-edit-toggle").click();
    await page.waitForSelector(".md-editor-view strong");
    assert.equal(await page.locator(".md-editor-view h1").innerText(), "Titulo");
    // buscar y reemplazar
    await act("Nuevo buscar y reemplazar");
    const sp = page.locator(".panel", { has: page.locator(".doRep") });
    await sp.locator(".cwd").fill(dir);
    await sp.locator(".q").fill("foo");
    await sp.locator(".q").press("Enter");
    await sp.locator(".sr-hit").first().waitFor();
    assert.equal(await sp.locator(".sr-hit").count(), 2);
    await sp.locator(".sr-hit[data-file='codigo.js']").click();      // abre el editor en la línea 2
    await page.waitForFunction(() => [...document.querySelectorAll(".panel .name")].some((e) => e.textContent === "codigo.js"));
    await sp.locator(".rep").fill("bar");
    await sp.locator(".doRep").evaluate((b) => b.click());        // confirm() lo acepta el helper
    await page.waitForTimeout(800);
    assert.match(fs.readFileSync(`${dir}/codigo.js`, "utf8"), /const bar = 2;/);
    assert.match(fs.readFileSync(`${dir}/LEEME.md`, "utf8"), /bar/);
    // deshacer el reemplazo
    await sp.locator(".undoRep").evaluate((b) => b.click());
    await page.waitForTimeout(800);
    assert.match(fs.readFileSync(`${dir}/codigo.js`, "utf8"), /const foo = 2;/);
    assert.match(fs.readFileSync(`${dir}/LEEME.md`, "utf8"), /foo/);
  });
});

test("panel de logs: sigue un archivo, resalta errores y filtra", async () => {
  const dir = tempRepo();
  const log = `${dir}/app.log`;
  fs.writeFileSync(log, "INFO arranca\n");
  await withApp(async ({ page, act }) => {
    await act("Nuevo panel de logs");
    await page.locator(".panel .src").fill(log);
    await page.locator(".panel .src").press("Enter");
    await page.waitForFunction(() => /arranca/.test(document.querySelector(".panel .out").innerText));
    fs.appendFileSync(log, "ERROR algo fallo\nDEBUG detalle\nWARN ojo\n");
    await page.waitForFunction(() => /algo fallo/.test(document.querySelector(".panel .out").innerText), null, { timeout: 8000 });
    const color = await page.evaluate(() => [...document.querySelectorAll(".panel .out div")].find((d) => /ERROR/.test(d.textContent)).style.color);
    assert.match(color, /danger/);
    await page.locator(".panel .lvl").click();
    await page.waitForFunction(() => !/arranca/.test(document.querySelector(".panel .out").innerText) && /ojo/.test(document.querySelector(".panel .out").innerText));
    await page.locator(".panel .lvl").click();
    await page.locator(".panel .flt").fill("detalle");
    await page.waitForFunction(() => document.querySelectorAll(".panel .out div").length === 1);
    // alerta: al aparecer una línea que coincide se resalta y se cuenta
    await page.locator(".panel .flt").fill("");
    await page.locator(".panel .alr").fill("/pago \\d+/");
    fs.appendFileSync(log, "INFO todo bien\nINFO pago 42 recibido\n");
    await page.waitForFunction(() => /1 alerta/.test(document.querySelector(".panel .st").textContent), null, { timeout: 8000 })
      .catch(async (e) => { throw new Error(e.message + " | st=" + await page.locator(".panel .st").innerText() + " | alr=" + await page.locator(".panel .alr").inputValue()); });
    const hit = await page.evaluate(() => [...document.querySelectorAll(".panel .out div")].find((d) => /pago 42/.test(d.textContent)).style.fontWeight);
    assert.equal(hit, "600");
  });
});

test("agentes encadenados: al terminar A, su resultado llega a B", async () => {
  const repo = tempRepo();
  const post = (p, b) => fetch(d.url + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.json());
  const b = await post("/api/agents", { id: "chainB", repo, prompt: "x", command: "cat" });
  const a = await post("/api/agents", { id: "chainA", repo, prompt: "x", command: "sleep 4; echo RESULTADO-DE-A; echo nuevo > nuevo.txt" });
  assert.ok(a.worktree && b.worktree, a.error ?? b.error);
  await post("/api/agents/chain", { links: [["chainA", "chainB"]] });
  const deadline = Date.now() + 25000;
  let txt = "";
  while (Date.now() < deadline) {
    const ev = (await (await fetch(d.url + "/api/agent/chainB/replay")).json()).events ?? [];
    txt = ev.map((e) => e.d).join("");
    if (/Resultado del agente/.test(txt)) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  assert.match(txt, /Resultado del agente/);
  assert.match(txt, /RESULTADO-DE-A/);
  assert.match(txt, /nuevo\.txt/);
  await post("/api/agents/chain", { links: [] });
});

test("compartir terminal en solo lectura: enlace temporal, sin escritura y revocable", async () => {
  const WebSocket = (await import("ws")).default;
  const s = await startDaemon({ port: 7813, token: "secreto" });
  const H = { authorization: "Bearer secreto", "content-type": "application/json" };
  try {
    const owner = new WebSocket(s.url.replace("http", "ws") + "/ws?token=secreto");
    await new Promise((r) => owner.on("open", r));
    owner.send(JSON.stringify({ type: "create", id: "shr", cols: 80, rows: 24, cwd: "/tmp" }));
    await new Promise((r) => setTimeout(r, 900));
    owner.send(JSON.stringify({ type: "input", id: "shr", data: "echo VISIBLE-$((40+2))\r" }));
    await new Promise((r) => setTimeout(r, 600));
    const sh = await (await fetch(s.url + "/api/share", { method: "POST", headers: H, body: JSON.stringify({ id: "shr", minutes: 5 }) })).json();
    assert.match(sh.path, /^\/s\/[\w-]+$/);
    assert.equal((await fetch(s.url + "/api/layouts")).status, 401, "sin token la API sigue cerrada");
    const page = await fetch(s.url + sh.path);                                  // sin token: el enlace basta
    assert.equal(page.status, 200); assert.match(await page.text(), /solo lectura/i);
    const token = sh.path.split("/").pop();
    const viewer = new WebSocket(s.url.replace("http", "ws") + "/ws?share=" + token);
    const got = [];
    viewer.on("message", (m) => got.push(JSON.parse(m.toString())));
    await new Promise((r) => viewer.on("open", r));
    await new Promise((r) => setTimeout(r, 500));
    assert.match(got.find((m) => m.type === "ready")?.replay ?? "", /VISIBLE-42/);
    viewer.send(JSON.stringify({ type: "input", id: "shr", data: "echo HACK-$((1+1))\r" }));   // el visor no puede escribir
    owner.send(JSON.stringify({ type: "input", id: "shr", data: "echo EN-VIVO-$((5+5))\r" }));
    await new Promise((r) => setTimeout(r, 900));
    const all = got.map((m) => m.data ?? m.replay ?? "").join("");
    assert.match(all, /EN-VIVO-10/); assert.ok(!/HACK-2/.test(all));
    assert.equal((await fetch(s.url + "/s/inventado")).status, 404);
    // un token de enlace no vale para la API ni para el ws normal
    await assert.rejects(() => new Promise((res, rej) => { const w = new WebSocket(s.url.replace("http", "ws") + "/ws?token=" + token); w.on("open", res); w.on("error", rej); }));
    const list = await (await fetch(s.url + "/api/share", { headers: H })).json();
    assert.equal(list.shares[0].shareId, sh.shareId);
    assert.ok(!JSON.stringify(list).includes(token));
    assert.equal(page.headers.get("cache-control"), "no-store");
    assert.equal((await fetch(s.url + "/api/layouts", { headers: { authorization: "Bearer " + token } })).status, 401);
    assert.equal((await fetch(s.url + "/api/share/revoke", { method: "POST", headers: H, body: JSON.stringify({ token: null }) })).status, 400);
    const second = new WebSocket(s.url.replace("http", "ws") + "/ws?share=" + token);
    await new Promise((r, j) => { second.once("open", r); second.once("error", j); });
    const closed = w => new Promise((r, j) => { const t = setTimeout(() => j(Error("viewer not disconnected")), 3000); w.once("close", (code, reason) => { clearTimeout(t); r([code, reason.toString()]); }); });
    const both = [closed(viewer), closed(second)];
    const rev = await (await fetch(s.url + "/api/share/revoke", { method: "POST", headers: H, body: JSON.stringify({ shareId: sh.shareId }) })).json();
    assert.equal(rev.ok, true);
    assert.deepEqual(await Promise.all(both), [[1008, "Enlace revocado"], [1008, "Enlace revocado"]]);
    assert.equal((await fetch(s.url + sh.path)).status, 404);
    await assert.rejects(() => new Promise((res, rej) => { const w = new WebSocket(s.url.replace("http", "ws") + "/ws?share=" + token); w.on("open", res); w.on("error", rej); }));
    // Revocar todos conserva la sesión del propietario, pero no las de invitados.
    const mk = async () => (await (await fetch(s.url + "/api/share", { method: "POST", headers: H, body: JSON.stringify({ id: "shr", minutes: 5 }) })).json()).path.split("/").pop();
    const t1 = await mk(), t2 = await mk();
    const open = async (t) => { const w = new WebSocket(s.url.replace("http", "ws") + "/ws?share=" + t); await new Promise((r, j) => { w.once("open", r); w.once("error", j); }); return w; };
    const a = await open(t1), b = await open(t2);
    const allClosed = [closed(a), closed(b)];
    await fetch(s.url + "/api/share/revoke", { method: "POST", headers: H, body: "{}" });
    assert.deepEqual(await Promise.all(allClosed), [[1008, "Enlace revocado"], [1008, "Enlace revocado"]]);
    assert.equal(owner.readyState, WebSocket.OPEN);
    const t3 = await mk(), c = await open(t3);
    const terminalClose = closed(c);
    owner.send(JSON.stringify({ type: "kill", id: "shr" }));
    assert.deepEqual(await terminalClose, [1008, "Terminal cerrada"]);
    assert.equal((await fetch(s.url + "/s/" + t3)).status, 404);
    owner.close();
  } finally { await s.stop(); }
});

test("inicio de sesión con código de dispositivo (GitHub y GitLab simulados)", async () => {
  let polls = 0;
  const mock = http.createServer((req, res) => {
    let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
      const j = (o) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
      if (req.url === "/login/device/code") return j({ device_code: "DEV1", user_code: "ABCD-1234", verification_uri: "http://127.0.0.1:7821/device", interval: 1, expires_in: 60 });
      if (req.url === "/login/oauth/access_token") return j(++polls < 2 ? { error: "authorization_pending" } : { access_token: "gho_secreto_de_prueba" });
      if (req.url === "/user") return j({ login: "oauth-user" });
      res.writeHead(404); res.end("{}");
    });
  });
  await new Promise((r) => mock.listen(7821, r));
  const s = await startDaemon({ port: 7814, env: { KERN_GITHUB_OAUTH: "http://127.0.0.1:7821", KERN_GITHUB_API: "http://127.0.0.1:7821", GITHUB_TOKEN: "" } });
  const post = (p, b) => fetch(s.url + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then(async (r) => ({ ok: r.ok, j: await r.json() }));
  try {
    assert.match((await post("/api/oauth/start", { provider: "github" })).j.error, /Client ID/);
    await fetch(s.url + "/api/secrets", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: "github_client_id", value: "Iv1.test" }) });
    const st = (await post("/api/oauth/start", { provider: "github" })).j;
    assert.equal(st.user_code, "ABCD-1234");
    assert.equal((await post("/api/oauth/poll", { id: st.id })).j.status, "pending");
    assert.equal((await post("/api/oauth/poll", { id: st.id })).j.status, "ok");
    const raw = await (await fetch(s.url + "/api/connections")).text();
    assert.match(raw, /oauth-user/); assert.ok(!raw.includes("gho_secreto_de_prueba"), "el token nunca se devuelve");
    assert.equal((await post("/api/oauth/poll", { id: st.id })).j.status, "error", "la sesión de inicio se consume");
    // la interfaz muestra el flujo con el código
    const app = await openApp(s.url);
    try {
      await app.act("Conectar cuentas");
      await app.page.waitForSelector("button[data-o='GitHub']");
    } finally { await app.browser.close(); }
  } finally { await s.stop(); mock.close(); }
});

test("secretos: se tachan en el historial y en la terminal compartida; el estado del cifrado se informa", async () => {
  const WebSocket = (await import("ws")).default;
  const s = await startDaemon({ port: 7815, token: "fixture-owner-0123456789", env: { KERN_NO_KEYCHAIN: "1" } });
  const J = { "content-type": "application/json", authorization: "Bearer fixture-owner-0123456789" };
  const TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
  try {
    const owner = new WebSocket(s.url.replace("http", "ws") + "/ws", { headers: J });
    await new Promise((r) => owner.on("open", r));
    owner.send(JSON.stringify({ type: "create", id: "sec1", cols: 100, rows: 24, cwd: "/tmp" }));
    await new Promise((r) => setTimeout(r, 900));
    const mk = async (redact) => (await (await fetch(s.url + "/api/share", { method: "POST", headers: J, body: JSON.stringify({ id: "sec1", minutes: 5, redact }) })).json()).path.split("/").pop();
    const view = async (tok) => { const got = []; const v = new WebSocket(s.url.replace("http", "ws") + "/ws?share=" + tok); v.on("message", (m) => got.push(JSON.parse(m.toString()))); await new Promise((r) => v.on("open", r)); return { got, close: () => v.close() }; };
    const safe = await view(await mk(true)), raw = await view(await mk(false));
    owner.send(JSON.stringify({ type: "input", id: "sec1", data: `echo TOK=${TOKEN} fin\r` }));
    await new Promise((r) => setTimeout(r, 1200));
    const txt = (v) => v.got.map((m) => m.data ?? m.replay ?? "").join("");
    assert.ok(!txt(safe).includes(TOKEN), "el visor con ocultar secretos no recibe el token");
    assert.match(txt(safe), /fin/);
    assert.ok(txt(raw).includes(TOKEN), "sin ocultar sí lo ve (opción explícita)");
    // historial: ni la búsqueda, ni el archivo en disco ni la exportación lo contienen
    await new Promise((r) => setTimeout(r, 400));
    assert.deepEqual((await (await fetch(s.url + "/api/history/search?q=" + TOKEN, { headers: J })).json()).hits, []);
    assert.match(await (await fetch(s.url + "/api/history/export?id=sec1&format=txt", { headers: J })).text(), /TOK=••••••/);
    assert.ok(!fs.readFileSync(`${s.home}/history/sec1.jsonl`, "utf8").includes(TOKEN), "nunca se escribe en disco");
    // política: ajustes y estado del cifrado
    const cfg = await (await fetch(s.url + "/api/settings", { method: "PUT", headers: J, body: JSON.stringify({ historyDays: 7 }) })).json();
    assert.equal(cfg.historyDays, 7); assert.equal(cfg.historyRedact, true);
    assert.equal((await (await fetch(s.url + "/api/secrets", { headers: J })).json()).protection, "none");
    safe.close(); raw.close(); owner.close();
  } finally { await s.stop(); }
});

test("editor de .env, variables en plantillas, QR del móvil y navegación con Alt+flechas", async () => {
  const dir = tempRepo();
  fs.writeFileSync(`${dir}/.env`, "A=1\n# comentario\nSECRET_KEY=abc def\n");
  await withApp(async ({ page, act, answers }) => {
    // .env: valores ocultos, aviso de .gitignore, edición y guardado conservando comentarios
    await act("Nuevo editor de variables");
    await page.locator(".panel .dir").fill(dir);
    await page.locator(".panel .load").click();
    await page.waitForSelector(".env-row[data-key='SECRET_KEY']");
    assert.equal(await page.locator(".env-row[data-key='SECRET_KEY'] .v").getAttribute("type"), "password");
    await page.waitForFunction(() => /no está en \.gitignore/.test(document.querySelector(".panel .warn")?.innerText ?? ""));
    await page.locator(".env-row[data-key='A'] .v").fill("2");
    await page.locator(".panel .nk").fill("NUEVA"); await page.locator(".panel .nv").fill("x y");
    await page.locator(".panel .add").click();
    await page.locator(".panel .save").click();
    await page.waitForTimeout(600);
    const env = fs.readFileSync(`${dir}/.env`, "utf8");
    assert.match(env, /^A=2$/m); assert.match(env, /# comentario/); assert.match(env, /^SECRET_KEY="abc def"$/m); assert.match(env, /^NUEVA="x y"$/m);
    // plantilla con variable
    answers.push(dir, "echo HOLA-VARIABLE");
    await act("Plantilla: Proyecto web");
    await page.waitForFunction(() => document.querySelectorAll(".panel").length === 5);
    await waitTerm(page, /HOLA-VARIABLE/);
    // QR: sin KERN_HOST abierto explica cómo activarlo
    await act("Abrir Celyn en el móvil");
    await page.waitForFunction(() => /solo escucha en este equipo/.test(document.body.innerText));
    await page.keyboard.press("Escape");
    // Alt+flechas: salta entre paneles
    const focusedTitle = () => page.evaluate(() => document.querySelector(".panel.focused .name")?.textContent);
    await page.locator(".panel", { has: page.locator(".ft-row, .files, .tree") }).first().locator(".panel-title").click();
    const before = await focusedTitle();
    await page.keyboard.press("Alt+ArrowRight");
    await page.waitForTimeout(300);
    assert.notEqual(await focusedTitle(), before, "Alt+flecha cambia el panel enfocado");
  });
});

test("git completo: preparar por archivo y por fragmento, commit, vista lado a lado, historial y ramas", async () => {
  const dir = tempRepo();
  const lines = Array.from({ length: 12 }, (_, i) => `l${i + 1}`);
  lines[0] = "PRIMERA"; lines[11] = "ULTIMA";           // dos fragmentos separados
  fs.writeFileSync(`${dir}/f.txt`, lines.join("\n") + "\n");
  fs.writeFileSync(`${dir}/nuevo.txt`, "hola\n");
  await withApp(async ({ page, act, answers }) => {
    await page.evaluate(() => window.kern.newPanel("git", { cwd: "~" }, "git"));
    const g = page.locator(".panel", { has: page.locator(".cmsg") });
    await g.locator(".cwd").fill(dir); await g.locator(".cwd").press("Enter");
    await g.locator(".frow[data-path='f.txt'][data-kind='unstaged']").waitFor();
    // dos fragmentos; preparar solo el primero
    await g.locator(".frow[data-path='f.txt'] > span").nth(1).click();
    await g.locator(".hunk").nth(1).waitFor();
    assert.equal(await g.locator(".hunk").count(), 2);
    await g.locator(".hst").first().click();
    await g.locator(".frow[data-path='f.txt'][data-kind='staged']").waitFor();
    await g.locator(".frow[data-path='f.txt'][data-kind='unstaged']").waitFor();
    // vista lado a lado
    await g.locator(".mode").click();
    await page.waitForFunction(() => document.querySelector(".panel .mode")?.textContent === "Unificado");
    // preparar el archivo nuevo con el botón +
    await g.locator(".frow[data-path='nuevo.txt'] .st").click();
    await g.locator(".frow[data-path='nuevo.txt'][data-kind='staged']").waitFor();
    // confirmar
    await g.locator(".cmsg").fill("primer commit desde Celyn");
    await g.locator(".commit").click();
    await page.waitForFunction(() => !document.querySelector(".panel .frow[data-kind='staged']"));
    assert.match(execSync("git log --oneline -n1", { cwd: dir }).toString(), /primer commit desde Celyn/);
    assert.match(execSync("git status --porcelain", { cwd: dir }).toString(), /^ M f\.txt/m);
    // historial
    await g.locator(".tab[data-t='history']").click();
    await page.waitForFunction(() => /primer commit desde Celyn/.test(document.querySelector(".panel .history")?.textContent ?? ""));
    // rama nueva desde el panel
    answers.push("feature/e2e");
    await g.locator(".newbr").click();
    await page.waitForFunction(() => document.querySelector(".panel .branches")?.value === "feature/e2e");
    assert.equal(execSync("git rev-parse --abbrev-ref HEAD", { cwd: dir }).toString().trim(), "feature/e2e");
  });
});

test("paneles de desarrollo: problemas, tests con repetir fallidos, TODO y formateo al guardar", async () => {
  const dir = fs.mkdtempSync(`${os.tmpdir()}/kern-dev-`);
  const bin = `${dir}/node_modules/.bin`;
  fs.mkdirSync(bin, { recursive: true }); fs.mkdirSync(`${dir}/src`);
  const fake = (name, body) => { fs.writeFileSync(`${bin}/${name}`, `#!/bin/sh\n${body}\n`); fs.chmodSync(`${bin}/${name}`, 0o755); };
  fake("tsc", `echo "src/a.ts(3,7): error TS2322: tipo incorrecto"\necho "src/a.ts(9,1): warning TS6133: variable sin usar"\nexit 2`);
  const res = (names) => JSON.stringify({ testResults: [{ name: "/x/m.test.ts", status: "failed", assertionResults: names }] });
  fake("vitest", `case "$*" in *"-t"*) echo '${res([{ fullName: "resta", status: "passed" }])}' ;; *) echo '${res([{ fullName: "suma", status: "passed", duration: 2 }, { fullName: "resta", status: "failed", failureMessages: ["expected 1 to be 2"] }])}'; exit 1 ;; esac`);
  fake("prettier", `sed 's/ *$//; s/;;*$/;/' "$1" | tr -s ' '`);
  fs.writeFileSync(`${dir}/package.json`, JSON.stringify({ devDependencies: { vitest: "2" } }));
  fs.writeFileSync(`${dir}/tsconfig.json`, "{}");
  fs.writeFileSync(`${dir}/src/a.ts`, "const a = 1;\n// TODO: pendiente de revisar\n// FIXME(dani) roto\n");
  await withApp(async ({ page }) => {
    const open = (t, n) => page.evaluate(([t, n]) => window.kern.newPanel(t, { cwd: "~" }, n), [t, n]);
    // problemas
    await open("problems", "problemas");
    const p = page.locator(".panel", { has: page.locator(".drow, .warn") }).last();
    const panel = (sel) => page.locator(".panel", { has: page.locator(sel) });
    await panel("input.warn").locator(".cwd").fill(dir);
    await panel("input.warn").locator(".run").click();
    await page.waitForFunction(() => document.body.innerText.includes("tipo incorrecto"));
    assert.match(await panel("input.warn").locator(".st").innerText(), /1 error, 1 aviso/);
    await panel("input.warn").locator(".drow").first().click();
    await page.waitForFunction(() => [...document.querySelectorAll(".panel .name")].some((e) => e.textContent === "a.ts"));
    // tests
    await open("tests", "tests");
    const t = panel("input.cov");
    await t.locator(".cwd").fill(dir); await t.locator(".run").click();
    await t.locator(".drow[data-s='fail']").waitFor();
    assert.match(await t.locator(".st").innerText(), /1 correctos, 1 fallidos/);
    await t.locator(".rerun").click();
    await t.locator(".drow[data-s='pass']").nth(1).waitFor();
    assert.match(await t.locator(".st").innerText(), /2 correctos, 0 fallidos/);
    // TODO
    await open("todos", "TODO");
    const td = panel("select.kind");
    await td.locator(".cwd").fill(dir); await td.locator(".cwd").press("Enter");
    await td.locator(".drow").nth(1).waitFor();
    assert.match(await td.locator(".res").innerText(), /pendiente de revisar[\s\S]*roto \(dani\)/);
    await td.locator(".kind").selectOption("FIXME");
    assert.equal(await td.locator(".drow").count(), 1);
    // formateo al guardar: el editor sustituye el texto por el de Prettier
    fs.writeFileSync(`${dir}/src/b.ts`, "const   b  =  2;;\n");
    await page.evaluate((f) => window.kern.newPanel("editor", { path: f }, "b.ts"), `${dir}/src/b.ts`);
    await page.waitForSelector(".monaco-editor .view-line");
    await page.waitForFunction(() => document.querySelector(".monaco-editor")?.textContent?.includes("const"));
    await page.locator(".monaco-editor").last().click();
    // el editor muestra el texto formateado ANTES de terminar de guardarlo: esperar a «kern:saved» (guardado + formateo completos) y no solo al texto
    await page.evaluate(() => { window.__e2eSaved = false; window.addEventListener("kern:saved", () => { window.__e2eSaved = true; }, { once: true }); });
    await page.keyboard.press("Control+s");
    await page.waitForFunction(() => window.__e2eSaved === true, null, { timeout: 8000 });
    await page.waitForFunction(() => [...document.querySelectorAll(".monaco-editor .view-lines")].some((v) => /const b = 2;$/.test(v.textContent.replace(/\s+/g, " ").trim())), null, { timeout: 8000 })
      .catch(async (e) => { throw new Error(e.message + " | disco=" + JSON.stringify(fs.readFileSync(`${dir}/src/b.ts`, "utf8")) + " | editores=" + JSON.stringify(await page.evaluate(() => [...document.querySelectorAll(".monaco-editor .view-lines")].map((v) => v.textContent)))); });
    assert.equal(fs.readFileSync(`${dir}/src/b.ts`, "utf8"), "const b = 2;\n");
  });
});

test("cliente HTTP: entornos con {{variables}}, peticiones guardadas y comparar respuestas", async () => {
  let n = 0;
  const srv = http.createServer((req, res) => { n++; res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ visita: n, ruta: req.url })); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = srv.address().port;
  try {
    await withApp(async ({ page, answers }) => {
      await page.evaluate(() => window.kern.newPanel("http", {}, "http"));
      const p = page.locator(".panel", { has: page.locator(".editenv") });
      await p.locator(".u").fill("{{base}}/uno");
      await p.locator(".go").click();
      await page.waitForFunction(() => /faltan variables: base/.test(document.querySelector(".panel .st")?.textContent ?? "") || [...document.querySelectorAll(".panel .st")].some((e) => /faltan variables: base/.test(e.textContent)));
      answers.push("local", `base=http://127.0.0.1:${port}`);
      await p.locator(".editenv").click();
      await page.waitForFunction(() => document.querySelector(".panel .env")?.value === "local");
      await p.locator(".go").click();
      await page.waitForFunction(() => [...document.querySelectorAll(".panel .out")].some((e) => /"visita": 1/.test(e.textContent)));
      assert.match(await p.locator(".out").innerText(), /"ruta": "\/uno"/);
      await p.locator(".pin").click();
      await p.locator(".go").click();
      await page.waitForFunction(() => [...document.querySelectorAll(".panel .out")].some((e) => /"visita": 2/.test(e.textContent)));
      await p.locator(".cmp").click();
      const diff = await p.locator(".out").innerText();
      assert.match(diff, /- {3}"visita": 1/); assert.match(diff, /\+ {3}"visita": 2/);
      // guardar la petición y recuperarla en otro panel
      answers.push("mi-peticion");
      await p.locator(".savereq").click();
      await page.evaluate(() => window.kern.newPanel("http", {}, "http2"));
      const p2 = page.locator(".panel", { has: page.locator(".editenv") }).last();
      await p2.locator(".col").selectOption("mi-peticion");
      assert.equal(await p2.locator(".u").inputValue(), "{{base}}/uno");
    });
  } finally { srv.close(); }
});

test("terminal con .env del proyecto: las variables llegan a la sesión nueva", async () => {
  const dir = fs.mkdtempSync(`${os.tmpdir()}/kern-envt-`);
  fs.writeFileSync(`${dir}/.env`, 'KERN_E2E_VAR="valor-del-env"\n');
  await withApp(async ({ page }) => {
    await page.evaluate((cwd) => window.kern.newPanel("terminal", { cwd, envFile: ".env" }, "t"), dir);
    await page.waitForSelector(".xterm");
    await page.waitForTimeout(800);
    await page.keyboard.type("echo [$KERN_E2E_VAR]");
    await page.keyboard.press("Enter");
    await waitTerm(page, /\[valor-del-env\]/);
  });
});

test("layouts antiguos o dañados se migran sin romper la app", async () => {
  await withApp(async ({ page }) => {
    const out = await page.evaluate(() => window.kern.migrateLayout({
      panels: [
        { id: "a", type: "terminal", x: 10, y: "no", props: { tabs: "mal", active: 7 } },
        { id: "a", type: "notes" },                     // id repetido
        { type: "git" },                                 // sin id
        { id: "b", type: "notes", w: 5, props: null },
        null,
      ],
      links: [["a", "b"], ["a", "zzz"], ["b", "b"], "roto"],
      view: { x: 3, zoom: 99 },
    }));
    assert.equal(out.version, 2);
    assert.deepEqual(out.panels.map((p) => p.id), ["a", "b"]);
    assert.deepEqual(out.panels[0].props, { tabs: [0], active: 0, view: "tabs" });
    assert.equal(out.panels[0].y, 0); assert.equal(out.panels[1].w, 120);
    assert.deepEqual(out.links, [["a", "b"]]);
    assert.deepEqual(out.view, { x: 3, y: 0, zoom: 4 });
    assert.deepEqual(await page.evaluate(() => window.kern.migrateLayout("basura")), { version: 2, panels: [], links: [], view: { x: 0, y: 0, zoom: 1 } });
  });
});

test("si el daemon se cae aparece el aviso de conexión y se recupera solo", async () => {
  const port = 7791;
  let s2 = await startDaemon({ port });
  try {
    const app = await openApp(s2.url);
    try {
      await app.page.evaluate(() => window.kern.newPanel("notes", {}, "n"));
      await s2.stop();
      await app.page.waitForSelector("#conn-banner", { timeout: 15000 });
      assert.match(await app.page.locator("#conn-banner").innerText(), /Sin conexión con el daemon/);
      s2 = await startDaemon({ port });
      await app.page.waitForSelector("#conn-banner", { state: "detached", timeout: 30000 });
      await app.page.waitForFunction(() => /recuperada/.test(document.querySelector("#toasts")?.textContent ?? ""));
    } finally { await app.browser.close(); }
  } finally { await s2.stop(); }
});

test("visita guiada: se abre desde la paleta, avanza con Intro y no vuelve a aparecer sola", async () => {
  await withApp(async ({ page, act }) => {
    assert.equal(await page.locator("#tour").count(), 0, "no aparece sola bajo automatización");
    await act("Ver la visita guiada");
    await page.waitForSelector("#tour");
    assert.match(await page.locator("#tour .tour-step").innerText(), /Paso 1 de 3/);
    await page.keyboard.press("Enter");
    assert.match(await page.locator("#tour .tour-step").innerText(), /Paso 2 de 3/);
    await page.locator("#tour .next").click();
    assert.equal(await page.locator("#tour .next").innerText(), "Empezar");
    await page.keyboard.press("Escape");
    await page.waitForSelector("#tour", { state: "detached" });
    assert.equal(await page.evaluate(() => localStorage.getItem("kern.tourDone")), "1");
  });
});

test("seguridad: una página ajena no puede usar el daemon (Origin y Host) y las respuestas llevan cabeceras de protección", async () => {
  const u = new URL(d.url);
  const raw = (method, path, headers = {}, body) => new Promise((resolve, reject) => {
    const r = http.request({ host: u.hostname, port: u.port, method, path, headers }, (res) => { let t = ""; res.on("data", (c) => (t += c)); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: t })); });
    r.on("error", reject); r.end(body);
  });
  const payload = JSON.stringify({ cwd: "~", command: "echo hola" });
  const ok = await raw("POST", "/api/run", { host: `${u.hostname}:${u.port}`, "content-type": "application/json" }, payload);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers["x-content-type-options"], "nosniff");
  assert.equal(ok.headers["x-frame-options"], "DENY");
  assert.match(ok.headers["content-security-policy"], /object-src 'none'/);
  assert.equal(ok.headers["cache-control"], "no-store");
  const evil = await raw("POST", "/api/run", { host: `${u.hostname}:${u.port}`, origin: "https://evil.example", "content-type": "text/plain" }, payload);
  assert.equal(evil.status, 403);
  assert.doesNotMatch(evil.text, /hola/);
  const rebind = await raw("POST", "/api/run", { host: "rebind.evil.example", "content-type": "application/json" }, payload);
  assert.equal(rebind.status, 403);
  // el WebSocket de otro origen también se rechaza
  const wsStatus = await new Promise((resolve) => {
    const r = http.request({ host: u.hostname, port: u.port, path: "/ws", headers: { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==", origin: "https://evil.example" } });
    r.on("response", (res) => resolve(res.statusCode)); r.on("upgrade", () => resolve(101)); r.on("error", () => resolve(0)); r.end();
  });
  assert.notEqual(wsStatus, 101);
});

test("depurador de Node: punto de parada con el clic en la línea, variables, evaluar y terminar", async () => {
  const dir = fs.mkdtempSync(`${os.tmpdir()}/kern-dbgui-`);
  fs.writeFileSync(`${dir}/app.js`, "function doble(n) {\n  const r = n * 2;\n  return r;\n}\nconsole.log('listo', doble(21));\n");
  await withApp(async ({ page }) => {
    await page.evaluate(([cwd]) => window.kern.newPanel("debug", { cwd, script: "app.js" }, "dbg"), [dir]);
    const p = page.locator(".panel", { has: page.locator(".start") });
    await p.locator(".ln[data-n='3'] .gut").waitFor();
    await p.locator(".ln[data-n='3'] .gut").click();
    await p.locator(".ln[data-n='3'] .dot").waitFor();
    await p.locator(".start").click();
    await page.waitForFunction(() => /primera línea/.test(document.querySelector(".panel .st").textContent));
    await p.locator(".cont").click();
    await page.waitForFunction(() => document.querySelector(".panel .ln.cur")?.dataset.n === "3");
    assert.match(await p.locator(".side").innerText(), /doble/);
    assert.match(await p.locator(".side").innerText(), /r\s+42/);
    assert.match(await p.locator(".side").innerText(), /n\s+21/);
    await p.locator(".eval").fill("n + r"); await p.locator(".eval").press("Enter");
    await page.waitForFunction(() => /= 63/.test(document.querySelector(".panel .evres").textContent));
    await p.locator(".cont").click();
    await page.waitForFunction(() => /Terminó con código 0/.test(document.querySelector(".panel .st").textContent), null, { timeout: 15000 });
    assert.match(await p.locator(".con").innerText(), /listo 42/);
  });
});

test("editor: F12 en un símbolo de un paquete de node_modules abre su archivo de tipos", async () => {
  const dir = fs.mkdtempSync(os.tmpdir() + "/kern-pkg-");
  fs.mkdirSync(dir + "/node_modules/mi-lib", { recursive: true });
  fs.writeFileSync(dir + "/node_modules/mi-lib/package.json", JSON.stringify({ name: "mi-lib", types: "index.d.ts" }));
  fs.writeFileSync(dir + "/node_modules/mi-lib/index.d.ts", "// tipos\n\nexport declare function saludar(n: string): string;\n");
  fs.writeFileSync(dir + "/a.ts", 'import { saludar } from "mi-lib";\nsaludar("x");\n');
  await withApp(async ({ page }) => {
    await page.evaluate((p) => window.kern.newPanel("editor", { path: p }, "a.ts"), dir + "/a.ts");
    await page.waitForSelector(".monaco-editor .view-line");
    const line = page.locator(".view-line", { hasText: 'saludar("x")' }).first();
    const deadline = Date.now() + 15000;
    let opened = false;
    while (Date.now() < deadline && !opened) {
      await line.click({ position: { x: 14, y: 8 } });
      await page.keyboard.press("F12");
      opened = await page.waitForFunction(() => [...document.querySelectorAll(".panel .name")].some((e) => e.textContent === "index.d.ts"), null, { timeout: 2000 }).then(() => true, () => false);
    }
    assert.ok(opened, "se abre index.d.ts");
    const pos = await page.evaluate(() => { const e = [...window.kern.panels.values()].find((p) => String(p.state.props.path).endsWith("index.d.ts")); return { line: e.state.props.line, path: e.state.props.path }; });
    assert.equal(pos.line, 3);
    assert.match(pos.path, /node_modules\/mi-lib\/index\.d\.ts$/);
  });
});

for (const [name, file, code, ln] of [
  ["TypeScript", "app.ts", "function doble(n: number): number {\n  const r: number = n * 2;\n  return r;\n}\nconsole.log('listo', doble(21));\n", 3],
  ["Python", "app.py", "def doble(n):\n    r = n * 2\n    return r\n\nprint('listo', doble(21))\n", 3],
]) {
  test(`depurador de ${name}: punto de parada, variables y terminar desde el panel`, async () => {
    const dir = fs.mkdtempSync(`${os.tmpdir()}/kern-dbgx-`);
    fs.writeFileSync(`${dir}/${file}`, code);
    await withApp(async ({ page }) => {
      await page.evaluate(([cwd, script]) => window.kern.newPanel("debug", { cwd, script }, "dbg"), [dir, file]);
      const p = page.locator(".panel", { has: page.locator(".start") });
      await p.locator(`.ln[data-n='${ln}'] .gut`).waitFor();
      await p.locator(`.ln[data-n='${ln}'] .gut`).click();
      await p.locator(`.ln[data-n='${ln}'] .dot`).waitFor();
      await p.locator(".start").click();
      await page.waitForFunction(() => /primera línea/.test(document.querySelector(".panel .st").textContent), null, { timeout: 15000 });
      await p.locator(".cont").click();
      await page.waitForFunction((n) => document.querySelector(".panel .ln.cur")?.dataset.n === String(n), ln, { timeout: 15000 });
      assert.match(await p.locator(".side").innerText(), /doble/);
      assert.match(await p.locator(".side").innerText(), /n\s+21/);
      await p.locator(".eval").fill("n + r"); await p.locator(".eval").press("Enter");
      await page.waitForFunction(() => /= 63/.test(document.querySelector(".panel .evres").textContent));
      await p.locator(".cont").click();
      await page.waitForFunction(() => /Terminó con código 0/.test(document.querySelector(".panel .st").textContent), null, { timeout: 15000 });
      assert.match(await p.locator(".con").innerText(), /listo 42/);
    });
  });
}

test("revisión de PR: archivos, diff con comentarios, comentar una línea y aprobar", async () => {
  const posts = [];
  const fake = http.createServer((req, res) => {
    let t = ""; req.on("data", (c) => (t += c));
    req.on("end", () => {
      const j = (o, code = 200) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
      if (req.method === "POST") { posts.push({ url: req.url, body: JSON.parse(t), auth: req.headers.authorization }); return j({ id: 1 }, 201); }
      const u = req.url;
      if (u === "/repos/o/r/pulls/7") return j({ title: "Arregla el login", body: "Detalle del cambio", user: { login: "ana" }, state: "open", head: { ref: "fix", sha: "abc123" }, base: { ref: "main" }, html_url: "http://x/pr/7" });
      if (u.startsWith("/repos/o/r/pulls/7/files")) return j([{ filename: "src/a.ts", status: "modified", additions: 2, deletions: 1, patch: "@@ -1,3 +1,4 @@\n uno\n-dos\n+DOS\n+extra\n tres" }, { filename: "b.md", status: "added", additions: 1, deletions: 0, patch: "@@ -0,0 +1 @@\n+hola" }]);
      if (u.startsWith("/repos/o/r/issues/7/comments")) return j([{ id: 1, user: { login: "bob" }, body: "gracias, lo miro", created_at: "2026-01-02T00:00:00Z" }]);
      if (u.startsWith("/repos/o/r/pulls/7/comments")) return j([{ id: 2, user: { login: "cy" }, body: "¿y el caso vacío?", created_at: "2026-01-01T00:00:00Z", path: "src/a.ts", line: 3 }]);
      j({}, 404);
    });
  });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  const s2 = await startDaemon({ port: 7793, env: { KERN_GITHUB_API: `http://127.0.0.1:${fake.address().port}`, GITHUB_TOKEN: "ghp-e2e" } });
  try {
    const app = await openApp(s2.url);
    try {
      const { page, answers } = app;
      await page.evaluate(() => window.kern.newPanel("review", { provider: "github", repo: "o/r", number: 7 }, "pr"));
      const p = page.locator(".panel", { has: page.locator(".ap") });
      await p.locator(".f").nth(1).waitFor();
      assert.match(await p.locator(".head").innerText(), /Arregla el login[\s\S]*ana[\s\S]*fix → main/);
      await p.locator(".f[data-p='src/a.ts']").click();
      await p.locator(".dl[data-line='3']").waitFor();
      assert.match(await p.locator(".diff").innerText(), /¿y el caso vacío\?/, "el comentario en línea aparece bajo su línea");
      assert.match(await p.locator(".conv").innerText(), /gracias, lo miro/);
      // comentar la línea 2 (la línea añadida «DOS»)
      answers.push("Mejor un nombre más claro");
      await p.locator(".dl[data-line='2'] .add").click();
      await page.waitForFunction(() => document.querySelectorAll(".panel").length > 0);
      await new Promise((r) => setTimeout(r, 600));
      assert.deepEqual(posts[0], { url: "/repos/o/r/pulls/7/comments", auth: "Bearer ghp-e2e", body: { body: "Mejor un nombre más claro", commit_id: "abc123", path: "src/a.ts", line: 2, side: "RIGHT" } });
      // aprobar
      answers.push("");
      await p.locator(".ap").click();
      await new Promise((r) => setTimeout(r, 600));
      assert.deepEqual(posts[1].body, { event: "APPROVE" });
      assert.equal(posts[1].url, "/repos/o/r/pulls/7/reviews");
    } finally { await app.browser.close(); }
  } finally { await s2.stop(); fake.close(); }
});

test("enlaces en la terminal: Ctrl+clic en ruta:línea:col abre el editor en esa línea", async () => {
  const dir = fs.mkdtempSync(`${os.tmpdir()}/kern-tlink-`);
  fs.mkdirSync(`${dir}/src`);
  fs.writeFileSync(`${dir}/src/x.ts`, "uno\ndos\ntres\ncuatro\n");
  await withApp(async ({ page }) => {
    await page.evaluate((cwd) => window.kern.newPanel("terminal", { cwd }, "t"), dir);
    await page.waitForSelector(".xterm");
    await page.waitForTimeout(800);
    await page.keyboard.type("echo FALLO en src/x.ts:3:2 y mira https://example.com/doc. fin");
    await page.keyboard.press("Enter");
    await waitTerm(page, /FALLO en src\/x\.ts:3:2/);
    // centro del texto «src/x.ts:3:2» en la fila de salida
    const spot = async (needle) => page.evaluate((needle) => {
      const rows = [...document.querySelectorAll(".xterm-rows > div")].filter((r) => r.textContent.startsWith("FALLO"));
      for (const row of rows) {
        const w = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) {
          const i = n.textContent.indexOf(needle);
          if (i >= 0) { const r = document.createRange(); r.setStart(n, i + 2); r.setEnd(n, i + 3); const b = r.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }
        }
      }
      return null;
    }, needle);
    let p = null;
    for (let i = 0; i < 40 && !p; i++) { p = await spot("src/x.ts:3:2"); if (!p) await page.waitForTimeout(250); }
    assert.ok(p, "se encuentra el texto en pantalla");
    await page.mouse.move(p.x, p.y);
    await page.waitForTimeout(250);
    await page.keyboard.down("Control"); await page.mouse.click(p.x, p.y); await page.keyboard.up("Control");
    await page.waitForFunction(() => [...document.querySelectorAll(".panel .name")].some((e) => e.textContent === "x.ts"), null, { timeout: 8000 });
    const pos = await page.evaluate(() => { const e = [...window.kern.panels.values()].find((p) => p.state.type === "editor"); return { line: e.state.props.line, column: e.state.props.column, path: e.state.props.path }; });
    assert.deepEqual(pos, { line: 3, column: 2, path: `${dir}/src/x.ts` });
    // sin Ctrl solo avisa
    await page.mouse.click(p.x, p.y);
    await page.waitForFunction(() => /Mantén Ctrl/.test(document.querySelector("#toasts")?.textContent ?? ""));
  });
});

test("atajos: Ctrl+/ muestra la lista, Esc la cierra, y la CSP no rompe la app", async () => {
  await withApp(async ({ page, errors }) => {
    const csp = [];
    page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    await page.reload();
    await page.waitForSelector("#empty:not([hidden])");
    await page.keyboard.press("Control+/");
    await page.waitForSelector("#shortcuts");
    assert.match(await page.textContent("#shortcuts"), /Paleta de comandos/);
    await page.keyboard.press("Escape");
    await page.waitForSelector("#shortcuts", { state: "detached" });
    await page.evaluate(() => window.kern.newPanel("editor", {}, "e"));
    await page.waitForSelector(".monaco-editor");
    await page.evaluate(() => window.kern.newPanel("terminal", { cwd: "~" }, "t"));
    await page.waitForSelector(".xterm");
    assert.deepEqual(csp, []);
  });
});

test("editor: F12 en un símbolo importado abre su definición en otro archivo", async () => {
  const dir = fs.mkdtempSync(os.tmpdir() + "/kern-def-");
  fs.writeFileSync(dir + "/b.ts", "// utilidades\n\nexport function saludo(n: string) {\n  return `hola ${n}`;\n}\n");
  fs.writeFileSync(dir + "/a.ts", 'import { saludo } from "./b";\nsaludo("x");\n');
  await withApp(async ({ page }) => {
    await page.evaluate((p) => window.kern.newPanel("editor", { path: p }, "a.ts"), dir + "/a.ts");
    await page.waitForSelector(".monaco-editor .view-line");
    await page.waitForFunction(() => document.querySelector(".monaco-editor")?.textContent?.includes("saludo"));
    const line = page.locator(".view-line", { hasText: 'saludo("x")' }).first();
    const deadline = Date.now() + 15000;
    let opened = false;
    while (Date.now() < deadline && !opened) {
      await line.click({ position: { x: 14, y: 8 } });
      await page.keyboard.press("F12");
      opened = await page.waitForFunction(() => [...document.querySelectorAll(".panel .name")].some((e) => e.textContent === "b.ts"), null, { timeout: 2000 }).then(() => true, () => false);
    }
    assert.ok(opened, "se abre b.ts");
    const pos = await page.evaluate(() => { const e = [...window.kern.panels.values()].find((p) => p.state.type === "editor" && String(p.state.props.path).endsWith("b.ts")); return { line: e.state.props.line, path: e.state.props.path }; });
    assert.equal(pos.line, 3);
    assert.ok(pos.path.endsWith("/b.ts"));
  });
});

test("carga: una terminal que escupe 300 mil líneas no congela la interfaz y termina entera", async () => {
  await withApp(async ({ page, act }) => {
    await act("Nueva terminal");
    await page.waitForSelector(".xterm");
    await page.click(".xterm");
    await page.waitForTimeout(800);
    // mide los fotogramas de la página mientras la terminal recibe el torrente
    await page.evaluate(() => { window.__gaps = []; let last = performance.now(); const f = (n) => { window.__gaps.push(n - last); last = n; requestAnimationFrame(f); }; requestAnimationFrame(f); });
    await page.keyboard.type("yes ruido-de-prueba | head -n 300000; echo FIN-$((40+2))\n");
    await waitTerm(page, /FIN-42/, 60000);
    const { max, n } = await page.evaluate(() => ({ max: Math.max(...window.__gaps.slice(3)), n: window.__gaps.length }));
    assert.ok(n > 20, "la página siguió pintando durante la salida (" + n + " fotogramas)");
    assert.ok(max < 2500, "ningún fotograma tardó más de 2,5 s (peor: " + Math.round(max) + " ms)");
    // la interfaz responde: se puede abrir la paleta con la terminal aún enfocada
    await page.keyboard.press("Control+k");
    await page.waitForSelector("#palette:not([hidden])");
    await page.keyboard.press("Escape");
  });
});

test("paleta: «/texto» busca en el proyecto y abre el archivo en su línea", async () => {
  const dir = fs.mkdtempSync(os.tmpdir() + "/kern-psearch-");
  fs.mkdirSync(dir + "/src");
  fs.writeFileSync(dir + "/src/uno.ts", "const a = 1;\nconst aguja_unica = 2;\n");
  fs.writeFileSync(dir + "/otro.md", "nada\n");
  await withApp(async ({ page }) => {
    await page.evaluate((cwd) => window.kern.newPanel("git", { cwd }, "g"), dir);
    await page.keyboard.press("Control+k");
    await page.fill("#palette-input", "/aguja_unica");
    await page.locator("#palette-list li", { hasText: "uno.ts:2" }).first().waitFor();
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => [...document.querySelectorAll(".panel .name")].some((e) => e.textContent === "uno.ts"));
    const pos = await page.evaluate(() => { const e = [...window.kern.panels.values()].find((p) => p.state.type === "editor"); return e.state.props.line; });
    assert.equal(pos, 2);
  });
});

test("problemas en vivo: al guardar un archivo se vuelve a analizar solo", async () => {
  const dir = fs.mkdtempSync(`${os.tmpdir()}/kern-live-`);
  const bin = `${dir}/node_modules/.bin`;
  fs.mkdirSync(bin, { recursive: true }); fs.mkdirSync(`${dir}/src`);
  fs.writeFileSync(`${bin}/tsc`, `#!/bin/sh\nif grep -q ROTO src/a.ts; then echo "src/a.ts(1,1): error TS1: esta roto"; exit 2; fi\nexit 0\n`);
  fs.chmodSync(`${bin}/tsc`, 0o755);
  fs.writeFileSync(`${dir}/package.json`, "{}"); fs.writeFileSync(`${dir}/tsconfig.json`, "{}");
  fs.writeFileSync(`${dir}/src/a.ts`, "const a = 1;\n");
  await withApp(async ({ page }) => {
    await page.evaluate(([cwd]) => { window.kern.newPanel("problems", { cwd, live: true }, "problemas"); }, [dir]);
    const pr = page.locator(".panel", { has: page.locator("input.live") });
    await pr.locator("input.live").waitFor();
    assert.equal(await pr.locator("input.live").isChecked(), true, "el modo en vivo se restaura");
    await pr.locator(".run").click();
    await page.waitForFunction(() => /Sin problemas/.test(document.body.innerText));
    await page.evaluate((p) => window.kern.newPanel("editor", { path: p }, "a.ts"), `${dir}/src/a.ts`);
    await page.waitForSelector(".monaco-editor .view-line");
    await page.click(".monaco-editor .view-lines");
    await page.keyboard.press("Control+a");
    await page.keyboard.type("ROTO");
    await page.keyboard.press("Control+s");
    await page.waitForFunction(() => document.body.innerText.includes("esta roto"), null, { timeout: 15000 });
  });
});

test("terminal SSH: reintenta sola cuando la conexión falla y para al salir con normalidad", async () => {
  const bin = fs.mkdtempSync(`${os.tmpdir()}/kern-ssh-`);
  const counter = `${bin}/n`;
  fs.writeFileSync(`${bin}/ssh`, `#!/bin/sh\nn=$(cat "${counter}" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "${counter}"\nif [ $n -lt 3 ]; then echo "ssh: connect to host caido"; exit 255; fi\necho "$*" > "${bin}/args"; echo "SESION-OK"\nexit 0\n`);
  fs.chmodSync(`${bin}/ssh`, 0o755);
  const s = await startDaemon({ port: 7840, env: { PATH: `${bin}:${process.env.PATH}` } });
  const app = await openApp(s.url);
  try {
    app.answers.push("dani@host.test:2222");
    await app.act("Nueva terminal SSH");
    await app.page.waitForSelector(".xterm");
    await waitTerm(app.page, /reintentando en 3 s/, 15000);
    await waitTerm(app.page, /SESION-OK/, 20000);
    assert.match(fs.readFileSync(`${bin}/args`, "utf8"), /^-o ServerAliveInterval=30 -o ServerAliveCountMax=3 -p 2222 dani@host\.test$/m);
    assert.equal(fs.readFileSync(counter, "utf8").trim(), "3");
    await app.page.waitForTimeout(4000);
    assert.equal(fs.readFileSync(counter, "utf8").trim(), "3", "al salir con código 0 ya no reconecta");
    assert.deepEqual(app.errors, []);
  } finally { await app.browser.close(); await s.stop(); }
});

// Accesibilidad: axe-core (WCAG 2.1 A/AA) en los cuatro temas y en las vistas principales
const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
for (const [name, theme, hc] of [["claro", "light", false], ["oscuro", "dark", false], ["claro con alto contraste", "light", true], ["oscuro con alto contraste", "dark", true]]) {
  test(`accesibilidad (${name}): sin violaciones WCAG A/AA en bienvenida, menú, paleta y todos los paneles`, async () => {
    await withApp(async ({ page }) => {
      await page.evaluate(([t, hc]) => { localStorage.setItem("kern.theme", t); localStorage.setItem("kern.themeMode", "manual"); localStorage.setItem("kern.contrast", hc ? "1" : "0"); }, [theme, hc]);
      await page.reload(); await page.waitForFunction(() => window.kern);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.contrast === "high"), hc);
      await page.addScriptTag({ path: AXE });
      const scan = async (where) => {
        const r = await page.evaluate(async () => await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"], exclude: [".xterm", ".monaco-editor"] }));
        const bad = r.violations.map((v) => `${v.id} (${v.impact}) ${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")}`);
        assert.deepEqual(bad, [], `${where}: ${bad.join("; ")}`);
      };
      await scan("bienvenida");
      await page.keyboard.press("Control+b"); await page.waitForTimeout(350); await scan("barra plegada"); await page.keyboard.press("Control+b");
      for (const f of await page.locator("#sidebar summary").all()) await f.click(); await page.waitForTimeout(350); await scan("barra lateral");
      await page.keyboard.press("Control+k"); await page.waitForTimeout(250); await scan("paleta"); await page.keyboard.press("Escape");
      await page.evaluate(() => { for (const [t, n] of [["notes", "n"], ["git", "g"], ["http", "h"], ["problems", "p"], ["tests", "t"], ["todos", "td"], ["audit", "a"], ["debug", "d"], ["search", "s"], ["logs", "l"], ["docker", "dk"], ["sql", "q"], ["files", "f"], ["status", "st"], ["env", "e"], ["review", "r"], ["github", "gh"], ["gitlab", "gl"], ["history", "hi"], ["browser", "b"]]) window.kern.newPanel(t, { cwd: "~" }, n); });
      await page.waitForTimeout(1200);
      await scan("paneles");
    });
  });
}

test("teclado: el árbol de archivos se recorre con flechas, se abre con Intro y las carpetas con las flechas laterales", async () => {
  const dir = fs.mkdtempSync(`${os.tmpdir()}/kern-tree-`);
  fs.mkdirSync(`${dir}/carpeta`); fs.writeFileSync(`${dir}/carpeta/dentro.txt`, "hola"); fs.writeFileSync(`${dir}/z.txt`, "z");
  await withApp(async ({ page }) => {
    await page.evaluate((root) => window.kern.newPanel("files", { root }, "arbol"), dir);
    const tree = page.locator(".tree[role='tree']");
    await tree.locator(".ft-row").nth(1).waitFor();
    await tree.focus();
    await page.keyboard.press("ArrowDown"); // primera fila ya activa al enfocar; esta pasa a la segunda
    assert.equal(await tree.locator(".ft-cur").getAttribute("aria-level"), "1");
    await page.keyboard.press("Home");
    assert.equal(await tree.locator(".ft-cur span").innerText(), "carpeta");
    await page.keyboard.press("ArrowRight"); // abre la carpeta
    await tree.locator(".ft-row", { hasText: "dentro.txt" }).waitFor();
    await page.keyboard.press("ArrowRight"); // entra en la carpeta
    assert.equal(await tree.locator(".ft-cur span").innerText(), "dentro.txt");
    assert.equal(await tree.locator(".ft-cur").getAttribute("aria-level"), "2");
    await page.keyboard.press("ArrowLeft"); // sube a la carpeta
    assert.equal(await tree.locator(".ft-cur span").innerText(), "carpeta");
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter"); // abre z.txt en el editor
    await page.waitForFunction(() => [...document.querySelectorAll(".panel .name")].some((e) => e.textContent === "z.txt"));
  });
});

test("alto contraste: se activa desde la paleta, se recuerda al recargar y Monaco usa su tema de contraste", async () => {
  await withApp(async ({ page, act }) => {
    await page.evaluate(() => { localStorage.removeItem("kern.contrast"); });
    await act("Alto contraste");
    assert.equal(await page.evaluate(() => document.documentElement.dataset.contrast), "high");
    assert.equal(await page.evaluate(() => localStorage.getItem("kern.contrast")), "1");
    await page.reload(); await page.waitForFunction(() => window.kern);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.contrast), "high");
    await page.evaluate(() => window.kern.newPanel("editor", {}, "e"));
    await page.waitForSelector(".monaco-editor.hc-black, .monaco-editor.hc-light");
    await act("Alto contraste");
    assert.equal(await page.evaluate(() => document.documentElement.dataset.contrast ?? "no"), "no");
  });
});

test("fondo del lienzo: griego y azteca desde la paleta, se mueven con el lienzo y se recuerdan", async () => {
  await withApp(async ({ page, act }) => {
    await page.evaluate(() => localStorage.removeItem("kern.backdrop"));
    await act("Fondo del lienzo: Griego");
    const bg = () => page.evaluate(() => { const v = document.getElementById("viewport"); return { img: v.style.backgroundImage, size: v.style.backgroundSize, pos: v.style.backgroundPosition, kind: v.dataset.backdrop }; });
    let b = await bg();
    assert.equal(b.kind, "griego"); assert.match(b.img, /data:image\/svg\+xml/); assert.equal(b.size, "48px 48px");
    await page.evaluate(() => window.kern.canvas.set(100, 50, 0.5));
    b = await bg();
    assert.equal(b.size, "24px 24px"); assert.equal(b.pos, "100px 50px");
    await act("Fondo del lienzo: Azteca");
    assert.equal((await bg()).kind, "azteca");
    await page.reload(); await page.waitForFunction(() => window.kern);
    assert.equal((await bg()).kind, "azteca", "se recuerda al recargar");
    // cada motivo con figuras genera un mosaico de 96 px y no rompe nada
    for (const [label, kind] of [["Azteca (sol)", "sol"], ["Azteca (pirámides)", "piramides"], ["Azteca (serpiente)", "serpiente"], ["Griego (columnas)", "columnas"], ["Maya (números)", "maya"]]) {
      await act("Fondo del lienzo: " + label);
      b = await bg();
      assert.equal(b.kind, kind); assert.match(b.img, /data:image\/svg\+xml/); assert.equal(b.size, "96px 96px");
    }
    await act("Fondo del lienzo: Puntos");
    b = await bg();
    assert.equal(b.kind, "puntos"); assert.equal(b.img, "");
  });
});

// PNG mínimo (degradado diagonal, 96×64) para probar la imagen de fondo sin depender de archivos externos
function gradientPng(w = 96, h = 64) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]); const o = Buffer.alloc(4); o.writeUInt32BE(d.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(b)); return Buffer.concat([o, b, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) { const v = Math.round(((x + y) / (w + h - 2)) * 255); raw.set([v, v, v], y * (w * 3 + 1) + 1 + x * 3); } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

test("fondo con imagen: rayos generados, imagen propia con efectos, atenuación, paneles translúcidos y quitarla", async () => {
  const img = `${fs.mkdtempSync(`${os.tmpdir()}/kern-wp-`)}/grad.png`;
  fs.writeFileSync(img, gradientPng());
  await withApp(async ({ page, act }) => {
    const vp = () => page.evaluate(() => { const v = document.getElementById("viewport"); return { kind: v.dataset.backdrop, img: v.style.backgroundImage, size: v.style.backgroundSize }; });
    await page.evaluate(() => { indexedDB.deleteDatabase("kern"); for (const k of ["kern.backdrop", "kern.wp.effect", "kern.wp.dim", "kern.glass"]) localStorage.removeItem(k); });
    await page.reload(); await page.waitForFunction(() => window.kern);
    // rayos generados
    await act("Fondo del lienzo: Rayos");
    await page.waitForFunction(() => /data:image\/jpeg/.test(document.getElementById("viewport").style.backgroundImage));
    assert.equal((await vp()).size, "cover");
    // sin imagen guardada no aparecen los ajustes de imagen
    await page.keyboard.press("Control+k"); await page.fill("#palette-input", "efecto:");
    assert.equal(await page.locator("#palette-list li", { hasText: "Imagen de fondo, efecto" }).count(), 0);
    await page.keyboard.press("Escape");
    // imagen propia
    const [fc] = await Promise.all([page.waitForEvent("filechooser"), (async () => { await page.keyboard.press("Control+k"); await page.fill("#palette-input", "imagen propia (elegir"); await page.locator("#palette-list li", { hasText: "Fondo del lienzo: imagen propia (elegir archivo…)" }).click(); })()]);
    await fc.setFiles(img);
    await page.waitForFunction(() => document.getElementById("viewport").dataset.backdrop === "imagen" && /blob:/.test(document.getElementById("viewport").style.backgroundImage), null, { timeout: 15000 });
    let b = await vp();
    assert.match(b.img, /linear-gradient/, "la atenuación por defecto se aplica");
    // punteado: la imagen resultante solo tiene dos colores
    await act("Imagen de fondo, efecto: Punteado");
    await page.waitForFunction((previous) => { const current = document.getElementById("viewport").style.backgroundImage; return /blob:/.test(current) && current !== previous; }, b.img);
    const colors = await page.evaluate(async () => {
      const url = /url\("([^"]+)"\)/.exec(document.getElementById("viewport").style.backgroundImage)[1];
      const im = new Image(); im.src = url; await im.decode();
      const c = document.createElement("canvas"); c.width = im.width; c.height = im.height; const g = c.getContext("2d"); g.drawImage(im, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data, set = new Set();
      for (let i = 0; i < d.length; i += 4) set.add(`${d[i]},${d[i + 1]},${d[i + 2]}`);
      return set.size;
    });
    assert.equal(colors, 2, "el punteado usa exactamente dos tintas");
    // atenuación y paneles translúcidos
    await act("Imagen de fondo: más tenue");
    assert.equal(await page.evaluate(() => localStorage.getItem("kern.wp.dim")), "55");
    await act("Paneles translúcidos");
    assert.equal(await page.evaluate(() => document.documentElement.dataset.glass), "1");
    await page.reload(); await page.waitForFunction(() => window.kern);
    await page.waitForFunction(() => document.getElementById("viewport").dataset.backdrop === "imagen" && /blob:/.test(document.getElementById("viewport").style.backgroundImage), null, { timeout: 15000 });
    assert.equal(await page.evaluate(() => document.documentElement.dataset.glass), "1", "se recuerda al recargar");
    // quitar la imagen vuelve a los puntos
    await act("Imagen de fondo: quitar");
    await page.waitForFunction(() => document.getElementById("viewport").dataset.backdrop === "puntos");
    await act("Paneles translúcidos");
  });
});

test("Voran: se presenta una vez, habla con la voz del sistema, avisa de los tests, se silencia y recuerda sus ajustes", async () => {
  const dir = fs.mkdtempSync(`${os.tmpdir()}/kern-voran-`);
  const bin = `${dir}/node_modules/.bin`;
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(`${bin}/vitest`, `#!/bin/sh\necho '${JSON.stringify({ testResults: [{ name: "/x/a.test.ts", status: "passed", assertionResults: [{ fullName: "uno", status: "passed" }, { fullName: "dos", status: "passed" }] }] })}'\n`);
  fs.chmodSync(`${bin}/vitest`, 0o755);
  fs.writeFileSync(`${dir}/package.json`, JSON.stringify({ devDependencies: { vitest: "2" } }));
  await withApp(async ({ page, act }) => {
    // voz falsa: el navegador sin cabeza no tiene voces, y así se ve qué dice Voran y con qué ajustes
    await page.addInitScript(() => {
      window.__spoken = [];
      window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
      Object.defineProperty(window, "speechSynthesis", { configurable: true, value: {
        speak(u) { window.__spoken.push({ text: u.text, pitch: u.pitch, rate: u.rate, volume: u.volume, voice: u.voice?.name }); setTimeout(() => u.onend && u.onend(), 40); },
        cancel() {}, getVoices() { return [{ name: "Voz de prueba", lang: "es-MX" }, { name: "English", lang: "en-US" }]; }, addEventListener() {},
      } });
      if (!sessionStorage.getItem("vr")) { sessionStorage.setItem("vr", "1"); localStorage.removeItem("kern.voran.met"); ["on", "voice", "rate", "pitch", "volume", "voiceName"].forEach((k) => localStorage.removeItem("kern.voran." + k)); }
    });
    await page.reload(); await page.waitForFunction(() => window.kern);
    const spoken = () => page.evaluate(() => window.__spoken.map((s) => s.text));
    assert.equal(await page.locator("#voran:not([hidden]) .vr-body").count(), 1, "Voran está en pantalla");
    // se presenta con el primer gesto, y solo esa vez
    await page.mouse.click(300, 300);
    await page.waitForFunction(() => window.__spoken.some((s) => /soy Voran/.test(s.text)));
    await page.reload(); await page.waitForFunction(() => window.kern); await page.mouse.click(300, 300); await page.waitForTimeout(400);
    assert.deepEqual((await spoken()).filter((t) => /soy Voran/.test(t)), [], "no se vuelve a presentar");
    // habla con una voz en español y lo escribe en la barra
    await act("Voran: decir algo");
    await page.waitForFunction(() => window.__spoken.some((s) => /la voz funciona/.test(s.text)));
    assert.match(await page.locator(".vr-bubble").innerText(), /la voz funciona/);
    const first = await page.evaluate(() => window.__spoken.at(-1));
    assert.equal(first.pitch, 0.7); assert.equal(first.rate, 1);
    // ajustes: más aguda y elegir voz; se recuerdan
    await act("Voran: voz más aguda");
    await act("Voran: voz Voz de prueba");
    await page.waitForFunction(() => window.__spoken.some((s) => /Esta es mi voz/.test(s.text)));
    const last = await page.evaluate(() => window.__spoken.at(-1));
    assert.equal(last.pitch, 0.8); assert.equal(last.voice, "Voz de prueba");
    // avisa de los resultados de los tests
    await page.evaluate((cwd) => window.kern.newPanel("tests", { cwd }, "tests"), dir);
    const tp = page.locator(".panel", { has: page.locator("input.cov") });
    await tp.locator(".run").click();
    await page.waitForFunction(() => window.__spoken.some((s) => /Los 2 tests pasaron/.test(s.text)));
    // silenciar: ya no habla, pero sigue avisando por escrito
    await page.locator(".vr-body").click();
    assert.equal(await page.locator(".vr-body").getAttribute("aria-pressed"), "true");
    const n = (await spoken()).length;
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("kern:say", { detail: { text: "Aviso en silencio", mood: "error" } })));
    await page.waitForFunction(() => /Aviso en silencio/.test(document.querySelector(".vr-bubble").textContent));
    assert.equal((await spoken()).length, n, "en silencio no pronuncia nada");
    assert.equal(await page.locator("#voran").getAttribute("data-mood"), "error");
    await page.waitForFunction(() => document.querySelector(".vr-cap").textContent === "Aviso en silencio");
    await act("Voran: ocultar");
    assert.equal(await page.locator("#voran").isHidden(), true);
    await act("Voran: mostrar");
  });
});

test("Voran: avisa de un comando largo, mueve las ondas mientras corre y cambia de color", async () => {
  await withApp(async ({ page, act }) => {
    await page.addInitScript(() => {
      window.__spoken = [];
      window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
      Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { speak(u) { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 40); }, cancel() {}, getVoices() { return []; }, addEventListener() {} } });
      localStorage.setItem("kern.voran.met", "1"); localStorage.setItem("kern.voran.longcmd", "3");
    });
    await page.reload(); await page.waitForFunction(() => window.kern);
    await act("Voran: color azul");
    assert.equal(await page.locator("#voran").evaluate((e) => e.style.getPropertyValue("--vr-accent")), "#4f8cff");
    await page.reload(); await page.waitForFunction(() => window.kern);
    assert.equal(await page.locator("#voran").evaluate((e) => e.style.getPropertyValue("--vr-accent")), "#4f8cff", "recuerda el color");
    // comando largo: piensa mientras corre y avisa al terminar
    await page.evaluate(() => window.kern.newPanel("terminal", {}, "t"));
    await page.locator(".xterm").first().click();
    await page.keyboard.type("sleep 5; echo hecho\n");
    await page.waitForFunction(() => document.getElementById("voran").dataset.busy === "1", null, { timeout: 8000 });
    await page.waitForFunction(() => window.__spoken.some((t) => /Terminó sleep/.test(t)), null, { timeout: 15000 }).catch(async (e) => { throw new Error(e.message + " spoken=" + JSON.stringify(await page.evaluate(() => [window.__spoken, document.querySelector(".vr-bubble").textContent]))); });
    assert.equal(await page.locator("#voran").getAttribute("data-busy"), "0");
  });
});

test("tareas por proyecto (con TODO importados) y resumen hablado al abrir", async () => {
  const dir = fs.mkdtempSync(`${os.tmpdir()}/kern-tareas-`);
  const sh = (c) => execSync(c, { cwd: dir, stdio: "pipe" });
  sh("git init -q && git config user.email a@b.c && git config user.name t");
  fs.writeFileSync(`${dir}/a.js`, "// TODO: arreglar esto\nconsole.log(1)\n");
  sh("git add -A && git commit -qm uno");
  fs.writeFileSync(`${dir}/b.js`, "x\n");
  await withApp(async ({ page, act }) => {
    await page.addInitScript((d) => {
      window.__spoken = [];
      window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
      Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { speak(u) { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 40); }, cancel() {}, getVoices() { return []; }, addEventListener() {} } });
      localStorage.setItem("kern.voran.met", "1"); localStorage.setItem("kern.repo", d); localStorage.removeItem("kern.voran.sumAt");
    }, dir);
    await page.reload(); await page.waitForFunction(() => window.kern);
    await page.mouse.click(300, 300);
    await page.waitForFunction(() => window.__spoken.some((t) => /1 archivo con cambios, 1 nota TODO en el código/.test(t)), null, { timeout: 15000 });
    // panel de tareas
    await page.evaluate((d) => window.kern.newPanel("tasks", { dir: d }, "tareas"), dir);
    const p = page.locator(".panel", { has: page.locator("input.new") });
    await p.locator("input.new").fill("Escribir la documentación"); await page.keyboard.press("Enter");
    await p.locator("button.imp").click();
    await p.locator("[role=listitem]").nth(1).waitFor();
    assert.equal(await p.locator("[role=listitem]").count(), 2);
    assert.match(await p.locator("[role=listitem]").nth(1).innerText(), /TODO: arreglar esto\s+a\.js:1/);
    await p.locator("[role=listitem]").first().locator("input").check();
    await p.locator("button.imp").click(); await page.waitForTimeout(300);
    assert.equal(await p.locator("[role=listitem]").count(), 2, "no duplica al importar otra vez");
    await page.waitForTimeout(600);
    // sobrevive a recargar: queda en el daemon
    await page.reload(); await page.waitForFunction(() => window.kern);
    const p2 = page.locator(".panel", { has: page.locator("input.new") });
    await p2.locator("[role=listitem]").nth(1).waitFor();
    assert.equal(await p2.locator("[role=listitem]").first().locator("input").isChecked(), true);
    await p2.locator("button.clr").click();
    assert.equal(await p2.locator("[role=listitem]").count(), 1);
  });
});

test("pomodoro: cuenta el trabajo, avisa del descanso y apunta el tiempo al proyecto", async () => {
  const dir = fs.mkdtempSync(`${os.tmpdir()}/kern-pomo-`);
  await withApp(async ({ page }) => {
    await page.addInitScript(() => {
      window.__spoken = [];
      window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
      Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { speak(u) { window.__spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 40); }, cancel() {}, getVoices() { return []; }, addEventListener() {} } });
      localStorage.setItem("kern.voran.met", "1"); localStorage.setItem("kern.voran.summary", "0");
    });
    await page.reload(); await page.waitForFunction(() => window.kern);
    await page.evaluate((d) => window.kern.newPanel("pomodoro", { dir: d, work: "0.1", brk: "0.05" }, "pomodoro"), dir);
    const p = page.locator(".panel", { has: page.locator(".clock") });
    assert.equal(await p.locator(".clock").innerText(), "00:06");
    await p.locator(".go").click();
    assert.equal(await p.locator(".phase").innerText(), "Trabajando");
    await page.waitForFunction(() => window.__spoken.some((t) => /Descansa/.test(t)), null, { timeout: 15000 });
    await page.waitForFunction(() => window.__spoken.some((t) => /Se acabó el descanso/.test(t)), null, { timeout: 15000 });
    await p.locator(".go").click(); // pausa
    const j = await page.evaluate(async (d) => (await fetch("/api/time?dir=" + encodeURIComponent(d))).json(), dir);
    assert.equal(j.days.length, 7);
    assert.ok(j.total >= 4 && j.total <= 12, "apuntó unos 6 s de trabajo, no " + j.total);
  });
});

test("plantillas nuevas: Día de trabajo y Frontend crean sus paneles", async () => {
  const dir = tempRepo();
  await withApp(async ({ page, act, answers }) => {
    answers.push(dir);
    await act("Plantilla: Día de trabajo");
    await page.waitForFunction(() => document.querySelectorAll(".panel").length === 5);
    assert.equal(await page.locator(".panel .clock").count(), 1, "trae el pomodoro");
    assert.equal(await page.locator(".panel input.new").count(), 1, "trae las tareas");
    const names = await page.evaluate(() => window.kern ? true : false); assert.ok(names);
    answers.push(dir, "npm run dev", "about:blank");
    await act("Plantilla: Frontend");
    await page.waitForFunction(() => document.querySelector(".panel input.live") && document.querySelector(".panel input.cov"));
  });
});

test("portapapeles: historial al copiar, insertar desde la paleta y fragmentos guardados", async () => {
  await withApp(async ({ page, act, answers }) => {
    await page.evaluate(() => { window.kern.newPanel("notes", { text: "" }, "a"); window.kern.newPanel("notes", { text: "" }, "b"); });
    await page.waitForFunction(() => document.querySelectorAll(".panel textarea").length === 2);
    const a = page.locator(".panel textarea").nth(0), b = page.locator(".panel textarea").nth(1);
    await a.fill("echo hola mundo"); await a.focus(); await page.keyboard.press("Control+A"); await page.keyboard.press("Control+C");
    await b.click();
    await act("Portapapeles 1: echo hola mundo");
    await page.waitForFunction(() => [...document.querySelectorAll(".panel textarea")].some((t, i) => i === 1 && t.value === "echo hola mundo"));
    // fragmento guardado: sobrevive a recargar
    answers.push("saludo");
    await act("Portapapeles: guardar el último como fragmento…");
    await page.reload(); await page.waitForFunction(() => window.kern);
    await page.locator(".panel textarea").nth(0).click({ force: true });
    await act("Fragmento: saludo");
    await page.waitForFunction(() => document.querySelector(".panel textarea").value.includes("echo hola mundo"));
    await act("Fragmento: borrar saludo");
    assert.equal(await page.evaluate(() => localStorage.getItem("kern.snippets")), "[]");
  });
});

test("comparar: dos archivos lado a lado y dos ramas con sus archivos distintos", async () => {
  const dir = fs.mkdtempSync(`${os.tmpdir()}/kern-cmp-`);
  const sh = (c) => execSync(c, { cwd: dir, stdio: "pipe" });
  sh("git init -q -b main && git config user.email a@b.c && git config user.name t");
  fs.writeFileSync(`${dir}/a.txt`, "uno\ndos\ntres\n"); fs.writeFileSync(`${dir}/b.txt`, "uno\nDOS\ntres\ncuatro\n");
  sh("git add -A && git commit -qm uno && git checkout -q -b otra");
  fs.writeFileSync(`${dir}/a.txt`, "uno\nDOS\ntres\n"); fs.writeFileSync(`${dir}/nuevo.txt`, "hola\n");
  sh("git add -A && git commit -qm dos");
  await withApp(async ({ page }) => {
    await page.evaluate(([d]) => window.kern.newPanel("compare", { mode: "files", repo: d, a: d + "/a.txt", b: d + "/b.txt" }, "cmp"), [dir]);
    const p = page.locator(".panel", { has: page.locator(".view") });
    await p.locator(".cl").first().waitFor();
    assert.match(await p.locator(".st").innerText(), /1 línea distinta/);
    const left = await p.locator(".cl").allInnerTexts(), right = await p.locator(".cr").allInnerTexts();
    assert.deepEqual(left.map((t) => t.trim()), ["uno", "DOS", "tres", "", ""]);
    assert.deepEqual(right.map((t) => t.trim()), ["uno", "DOS", "tres", "cuatro", ""]);
    // ramas
    await p.locator(".mode").selectOption("refs");
    await p.locator(".a").fill("main"); await p.locator(".b").fill("otra");
    await p.locator(".go").click();
    await p.locator(".cf").nth(1).waitFor();
    assert.deepEqual((await p.locator(".cf").allInnerTexts()).map((t) => t.replace(/\s+/g, "")), ["Ma.txt", "Anuevo.txt"]);
    await p.locator(".cf", { hasText: "a.txt" }).click();
    await page.waitForFunction(() => /1 línea distinta/.test(document.querySelector(".panel .st").textContent));
  });
});

test("paletas de color: se aplican, se recuerdan y cumplen WCAG AA en claro y oscuro", async () => {
  await withApp(async ({ page, act }) => {
    await page.evaluate(() => { localStorage.setItem("kern.themeMode", "manual"); localStorage.removeItem("kern.contrast"); });
    await page.reload(); await page.waitForFunction(() => window.kern);
    await page.addScriptTag({ path: AXE });
    await page.evaluate(() => { for (const [t, n] of [["notes", "n"], ["git", "g"], ["http", "h"], ["todos", "td"], ["tasks", "ta"], ["pomodoro", "po"], ["compare", "c"]]) window.kern.newPanel(t, {}, n); });
    await page.waitForTimeout(1000);
    for (const pal of ["calido", "oceano", "bosque", "violeta", "rosa", "grafito"]) {
      await act(`Paleta de color: ${pal}`);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.palette), pal);
      for (const theme of ["light", "dark"]) {
        await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
        const r = await page.evaluate(async () => await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa"], exclude: [".xterm", ".monaco-editor"] }));
        const bad = r.violations.map((v) => `${v.id} ${v.nodes.slice(0, 2).map((n) => n.target.join(" ")).join(" | ")}`);
        assert.deepEqual(bad, [], `${pal}/${theme}: ${bad.join("; ")}`);
      }
    }
    await page.reload(); await page.waitForFunction(() => window.kern);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.palette), "grafito", "se recuerda");
    await act("Paleta de color: celyn");
    assert.equal(await page.evaluate(() => document.documentElement.dataset.palette), undefined);
  });
});

test("fondos nuevos: nórdico, japonés, celta, cyberpunk y la aurora animada", async () => {
  await withApp(async ({ page, act }) => {
    await page.evaluate(() => localStorage.removeItem("kern.backdrop")); await page.reload(); await page.waitForFunction(() => window.kern);
    const vp = () => page.evaluate(() => { const v = document.getElementById("viewport"); return { kind: v.dataset.backdrop, img: v.style.backgroundImage, anim: getComputedStyle(v).animationName }; });
    for (const [label, kind] of [["Nórdico", "nordico"], ["Japonés", "japones"], ["Celta", "celta"], ["Cyberpunk", "cyberpunk"]]) {
      await act(`Fondo del lienzo: ${label}`);
      const v = await vp();
      assert.equal(v.kind, kind); assert.match(v.img, /data:image\/svg\+xml/, kind);
    }
    await act("Fondo del lienzo: Aurora");
    const a = await vp();
    assert.equal(a.kind, "aurora"); assert.equal(a.anim, "kern-aurora");
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal((await vp()).anim, "none", "con movimiento reducido se queda quieta");
  });
});

test("sonidos: apagados por defecto, suenan con los avisos al activarlos y respetan el volumen", async () => {
  await withApp(async ({ page, act }) => {
    await page.addInitScript(() => {
      if (sessionStorage.getItem("snd")) return; sessionStorage.setItem("snd", "1");
      for (const k of ["on", "startup", "volume"]) localStorage.removeItem("kern.sound." + k);
      localStorage.setItem("kern.voran.voice", "0"); localStorage.setItem("kern.voran.met", "1"); localStorage.setItem("kern.voran.summary", "0");
      window.__notes = [];
      window.AudioContext = class { constructor() { this.currentTime = 0; this.state = "running"; this.destination = {}; }
        createOscillator() { const o = { frequency: {}, connect: (x) => x, start: () => window.__notes.push(o.frequency.value), stop() {} }; return o; }
        createGain() { const g = { gain: { setValueAtTime() {}, exponentialRampToValueAtTime(v) { window.__vol = Math.max(window.__vol ?? 0, v); } }, connect: (x) => x }; return g; } resume() {} };
    });
    await page.reload(); await page.waitForFunction(() => window.kern);
    const say = (mood, text = "hola") => page.evaluate(([m, t]) => window.dispatchEvent(new CustomEvent("kern:say", { detail: { text: t, mood: m } })), [mood, text]);
    await say("ok");
    assert.equal(await page.evaluate(() => window.__notes.length), 0, "apagados por defecto");
    await act("Sonidos: activar");
    await page.waitForFunction(() => window.__notes.length === 2); // el "ok" de confirmación
    await page.evaluate(() => { window.__notes.length = 0; });
    await say("error");
    await page.waitForFunction(() => window.__notes.length === 2 && window.__notes[0] === 220);
    await page.evaluate(() => { window.__notes.length = 0; window.__vol = 0; });
    await say("info", "Descansa cinco minutos"); // aviso de descanso
    await page.waitForFunction(() => window.__notes.length === 3 && window.__notes[0] === 784);
    // el volumen se recuerda y escala el sonido
    await act("Sonidos: menos volumen");
    assert.equal(await page.evaluate(() => localStorage.getItem("kern.sound.volume")), "0.4");
    await act("Sonidos: desactivar");
    await page.evaluate(() => { window.__notes.length = 0; }); await say("ok");
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => window.__notes.length), 0);
  });
});

test("copia de seguridad: se hace a mano, no guarda secretos y se puede restaurar", async () => {
  await withApp(async ({ page, act, answers }) => {
    await act("Nueva nota");
    answers.push("copia-prueba"); await act("Guardar layout como");
    await page.waitForTimeout(500);
    await act("Copia de seguridad: hacer una ahora");
    const list = await page.evaluate(async () => (await (await fetch("/api/backups")).json()).backups);
    assert.ok(list.length >= 1 && list[0].files >= 1);
    const name = list[0].name;
    // se rompe el layout y se restaura
    await page.evaluate(async () => { await fetch("/api/layout/copia-prueba", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ panels: [] }) }); });
    const broken = await page.evaluate(async () => JSON.stringify(await (await fetch("/api/layout/copia-prueba")).json()));
    assert.match(broken, /"panels":\[\]/);
    const before = await page.evaluate(async () => (await (await fetch("/api/backups")).json()).backups.length);
    await act(`Copia de seguridad: restaurar ${name}`);
    await page.waitForFunction((n) => fetch("/api/backups").then((r) => r.json()).then((j) => j.backups.length > n), before);
    // La copia «previa» se crea ANTES de escribir los archivos: esperar el resultado real, no solo el conteo (las escrituras atómicas con fsync alargan la ventana).
    await page.waitForFunction(() => fetch("/api/layout/copia-prueba").then((r) => r.text()).then((t) => /"type":"notes"/.test(t)), null, { timeout: 15000 });
    const fixed = await page.evaluate(async () => JSON.stringify(await (await fetch("/api/layout/copia-prueba")).json()));
    assert.match(fixed, /"type":"notes"/);
    assert.equal(fixed.includes('"panels":[]'), false);
  });
});

test("licencia comercial: clave firmada se activa, la falsa o vencida se rechaza y se puede quitar", async () => {
  const crypto = await import("node:crypto");
  const kp = crypto.generateKeyPairSync("ed25519");
  const pub = kp.publicKey.export({ type: "spki", format: "der" }).toString("base64url");
  const sign = (over) => {
    const info = { id: "t1", name: "Prueba SA", plan: "comercial", iat: Date.now(), exp: 0, ...over };
    const data = Buffer.from(JSON.stringify(info)).toString("base64url");
    return `KERN-${data}.${crypto.sign(null, Buffer.from(data), kp.privateKey).toString("base64url")}`;
  };
  const s = await startDaemon({ port: 7840, env: { KERN_LICENSE_PUBKEY: pub } });
  const app = await openApp(s.url);
  try {
    const { page, act, answers } = app;
    const status = () => page.evaluate(async () => (await fetch("/api/license")).json());
    assert.deepEqual(await status(), { state: "noncommercial", configured: true });
    // clave inventada, de otro vendedor y vencida: no se activan
    answers.push("KERN-inventada"); await act("Licencia: activar con una clave");
    await page.locator("text=Error:").first().waitFor();
    const other = crypto.generateKeyPairSync("ed25519");
    const data = Buffer.from(JSON.stringify({ id: "x", name: "Ajeno", plan: "c", iat: 1, exp: 0 })).toString("base64url");
    answers.push(`KERN-${data}.${crypto.sign(null, Buffer.from(data), other.privateKey).toString("base64url")}`); await act("Licencia: activar con una clave");
    answers.push(sign({ exp: Date.now() - 1000 })); await act("Licencia: activar con una clave");
    await page.waitForTimeout(500);
    assert.equal((await status()).state, "noncommercial");
    // clave buena
    answers.push(sign({ exp: Date.now() + 30 * 86400_000 })); await act("Licencia: activar con una clave");
    await page.locator("text=Licencia activada para Prueba SA").waitFor();
    assert.deepEqual({ ...(await status()), exp: 0 }, { state: "commercial", name: "Prueba SA", plan: "comercial", exp: 0 });
    // sobrevive a recargar y se puede quitar
    await page.reload(); await page.waitForFunction(() => window.kern);
    assert.equal((await status()).state, "commercial");
    await act("Licencia: quitar la clave");
    await page.waitForTimeout(400);
    assert.equal((await status()).state, "noncommercial");
    assert.deepEqual(app.errors, []);
  } finally { await app.browser.close(); await s.stop(); }
});

test("licencia: sin clave pública configurada la app no pide nada y no deja activar", async () => {
  const s = await startDaemon({ port: 7841 });
  try {
    assert.deepEqual(await (await fetch(s.url + "/api/license")).json(), { state: "noncommercial", configured: false });
    const r = await fetch(s.url + "/api/license", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: "KERN-a.b" }) });
    assert.equal(r.status, 400);
  } finally { await s.stop(); }
});

test("AT-03: plugins privilegiados requieren consentimiento explícito", async () => {
  for (const enabled of ["0", "1"]) {
    const s = await startDaemon({ port: enabled === "1" ? 7901 : 7900, env: { KERN_ENABLE_TRUSTED_PLUGINS: enabled } });
    try {
      const dir = path.join(s.home, "plugins");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "fixture.js"), "export default () => {};");
      const listed = await (await fetch(s.url + "/api/plugins")).json();
      assert.deepEqual(listed.plugins, enabled === "1" ? ["fixture.js"] : []);
      assert.equal((await fetch(s.url + "/plugins/fixture.js")).status, enabled === "1" ? 200 : 404);
      assert.equal((await fetch(s.url + "/api/desktop-proof?nonce=" + "a".repeat(64))).status, 404);
    } finally { await s.stop(); }
  }
});

test("AT-03: iframe de navegador no comparte origen ni almacenamiento", async () => {
  await withApp(async ({ page }) => {
    await page.evaluate(() => window.kern.newPanel("browser", {}, "aislado"));
    const frame = page.locator('iframe[title="Página web"]');
    assert.equal(await frame.getAttribute("sandbox"), "allow-scripts allow-forms");
    const result = await frame.contentFrame().locator("body").evaluate(() => {
      try { void window.parent.document; return "accessible"; } catch { return "isolated"; }
    });
    assert.equal(result, "isolated");
  });
});

test("AT-04: daemon sin autenticación no emite enlaces de invitado", async () => {
  const r = await fetch(d.url + "/api/share", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "any", minutes: 5 }) });
  assert.equal(r.status, 403);
});

test("AT-05: vault bloqueado preserva archivo y layout antiguos; no escribe ni borra", async () => {
  const s = await startDaemon({ port: 7902, env: { KERN_NO_KEYCHAIN: "1" } });
  try {
    const file = path.join(s.home, "secrets.json");
    const old = JSON.stringify({ github_token: "legacy-fixture-value" });
    fs.writeFileSync(file, old);
    const status = await (await fetch(s.url + "/api/secrets")).json();
    assert.equal(status.locked, true); assert.deepEqual(status.configured, []);
    const put = (value) => fetch(s.url + "/api/secrets", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: "github_token", value }) });
    assert.equal((await put("replacement")).status, 400);
    assert.equal((await put("")).status, 400);
    assert.equal(fs.readFileSync(file, "utf8"), old);
    const dir = path.join(s.home, "layouts"); fs.mkdirSync(dir, { recursive: true });
    const layout = JSON.stringify({ panels: [{ type: "sql", props: { db: "postgres://user:legacy-fixture-password@localhost/db" } }] });
    const lf = path.join(dir, "legacy.json"); fs.writeFileSync(lf, layout);
    const r = await fetch(s.url + "/api/layout/legacy");
    assert.equal(r.ok, false); assert.ok(!(await r.text()).includes("legacy-fixture-password"));
    assert.equal((await fetch(s.url + "/api/layout/legacy", { method: "PUT", headers: { "content-type": "application/json" }, body: "{}" })).ok, false);
    assert.equal(fs.readFileSync(lf, "utf8"), layout);
  } finally { await s.stop(); }
});

test("AT-05: migra URL SQL y secreto legado antes de entregar layout", async () => {
  const s = await startDaemon({ port: 7903 });
  try {
    const file = path.join(s.home, "secrets.json");
    fs.writeFileSync(file, JSON.stringify({ github_token: "synthetic-legacy-value" }));
    const dir = path.join(s.home, "layouts"); fs.mkdirSync(dir, { recursive: true });
    const lf = path.join(dir, "legacy.json");
    fs.writeFileSync(lf, JSON.stringify({ panels: [{ type: "sql", props: { db: "postgres://user:synthetic-sql-password@localhost/db" } }] }));
    const r = await fetch(s.url + "/api/layout/legacy"); assert.equal(r.status, 200);
    const layout = await r.json(); assert.match(layout.panels[0].props.db, /^@migrated-/);
    assert.ok(!fs.readFileSync(lf, "utf8").includes("synthetic-sql-password"));
    const stored = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.ok(Object.values(stored).every(v => v.startsWith("enc2:")));
    assert.ok(!JSON.stringify(stored).includes("synthetic-"));
    assert.deepEqual((await (await fetch(s.url + "/api/sql/connections")).json()).names, [layout.panels[0].props.db.slice(1)]);
  } finally { await s.stop(); }
});

test("AT-06: oversized HTTP, invalid schemas, WS frames and terminal quota leave daemon responsive", { timeout: 30000 }, async () => {
  const WS = (await import("ws")).default;
  const s = await startDaemon({ port: 7896, env: { KERN_MAX_BODY_BYTES: "1024", KERN_MAX_WS_BYTES: "1024", KERN_MAX_TERMINALS: "1", KERN_WS_RATE: "3" } });
  const peers = [];
  const post = (body) => fetch(s.url + "/api/command", { method: "POST", headers: { "content-type": "application/json" }, body });
  const connect = async () => {
    const ws = new WS(s.url.replace("http", "ws") + "/ws");
    peers.push(ws);
    await new Promise((resolve, reject) => { ws.once("open", resolve); ws.once("error", reject); });
    return ws;
  };
  const rejected = async (ws, message) => {
    const closed = new Promise(resolve => ws.once("close", resolve));
    ws.send(message);
    return await closed;
  };
  try {
    assert.equal((await post("x".repeat(2048))).status, 413);
    assert.equal((await post("{")).status, 400);
    assert.equal((await post("null")).status, 400);
    const chunked = await new Promise((resolve, reject) => {
      const req = http.request(s.url + "/api/command", { method: "POST", headers: { "content-type": "application/json" } }, res => { res.resume(); resolve(res.statusCode); });
      req.on("error", reject); req.write("x".repeat(700)); req.end("x".repeat(700));
    });
    assert.equal(chunked, 413);
    assert.equal(await rejected(await connect(), '{"type":"resize","id":"x","cols":0,"rows":24}'), 1008);
    assert.equal(await rejected(await connect(), "x".repeat(2048)), 1009);
    const owner = await connect();
    const ready = new Promise(resolve => owner.on("message", m => { if (JSON.parse(m.toString()).type === "ready") resolve(); }));
    owner.send(JSON.stringify({ type: "create", id: "quota-one", cols: 80, rows: 24 }));
    await ready;
    assert.equal(await rejected(owner, JSON.stringify({ type: "create", id: "quota-two", cols: 80, rows: 24 })), 1008);
    const flood = await connect();
    const done = new Promise(resolve => flood.once("close", resolve));
    for (let i = 0; i < 30; i++) flood.send(JSON.stringify({ type: "resize", id: "none", cols: 80, rows: 24 }));
    assert.equal(await done, 1008);
    assert.equal((await fetch(s.url + "/api/info")).status, 200);
    const cleanup = await connect();
    cleanup.send(JSON.stringify({ type: "kill", id: "quota-one" }));
  } finally { for (const ws of peers) ws.terminate(); await s.stop(); }
});

test("AT-06: HTTP concurrency, repeated rejections and recovery", { timeout: 30000 }, async () => {
  const s = await startDaemon({ port: 7897, env: { KERN_MAX_HTTP_ACTIVE: "1", KERN_HTTP_RATE: "300", KERN_MAX_BODY_BYTES: "1024" } });
  let held;
  try {
    const completion = new Promise((resolve, reject) => {
      held = http.request(s.url + "/api/command", { method: "POST", headers: { "content-type": "application/json" } }, res => { res.resume(); resolve(res.statusCode); });
      held.on("error", reject); held.write("{");
    });
    let saturated = false;
    for (let i = 0; i < 30; i++) {
      if ((await fetch(s.url + "/api/info")).status === 429) { saturated = true; break; }
      await new Promise(r => setTimeout(r, 50));
    }
    assert.equal(saturated, true);
    held.end("}");
    assert.equal(await completion, 200);
    for (let i = 0; i < 100; i++) {
      const res = await fetch(s.url + "/api/settings", { method: "PUT", body: '{"historyRecord":"false"}' });
      assert.equal(res.status, 400); await res.text();
    }
    assert.equal((await fetch(s.url + "/api/info")).status, 200);
    assert.equal((await fetch(s.url + "/api/settings")).status, 200);
  } finally { held?.destroy(); await s.stop(); }
});

test("apagado ordenado: SIGTERM sale con código 0, registra daemon.stop y deja la cadena de auditoría íntegra", { skip: process.platform === "win32" && "Windows no entrega SIGTERM: proc.kill() termina el proceso de golpe (límite documentado, doc 30)" }, async () => {
  const dd = await startDaemon({ port: 7920 });
  const proc = dd.proc;
  try {
    const done = new Promise((r) => proc.once("exit", (code, sig) => r({ code, sig })));
    proc.kill("SIGTERM");
    const r = await Promise.race([done, new Promise((res) => setTimeout(() => res("timeout"), 8000))]);
    assert.notEqual(r, "timeout", "el daemon no terminó en 8 s");
    assert.deepEqual(r, { code: 0, sig: null });
    const lines = fs.readFileSync(path.join(dd.home, "audit.log"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    assert.equal(lines.at(-1).event, "daemon.stop", "el último evento debe ser daemon.stop");
    for (let i = 1; i < lines.length; i++) assert.equal(lines[i].prev, lines[i - 1].h, "cadena rota en la línea " + (i + 1));
  } finally { await dd.stop(); }
});

test("marca Celyn: el daemon funciona solo con variables CELYN_* (home, puerto, token, límites) y sin ninguna KERN_*", { timeout: 30000 }, async () => {
  const token = "celyn-token-0123456789abcdef";
  const s = await startDaemon({ port: 7921, token, brand: "celyn", env: { KERN_MAX_BODY_BYTES: "1024" } });
  const auth = { authorization: "Bearer " + token };
  try {
    assert.equal((await fetch(s.url + "/api/info")).status, 401, "sin token debe rechazarse (CELYN_TOKEN aplicado)");
    const info = await fetch(s.url + "/api/info", { headers: auth });
    assert.equal(info.status, 200);
    assert.equal((await info.json()).auth, true);
    const post = (body) => fetch(s.url + "/api/command", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body });
    assert.equal((await post("x".repeat(2048))).status, 413, "CELYN_MAX_BODY_BYTES aplicado");
    // la auditoría se escribe en segundo plano: puede llegar un instante después de la respuesta
    const log = path.join(s.home, "audit.log");
    for (let i = 0; i < 50 && !fs.existsSync(log); i++) await new Promise((r) => setTimeout(r, 100));
    assert.ok(fs.existsSync(log), "la auditoría se escribe en CELYN_HOME");
  } finally { await s.stop(); }
});

test("marca Celyn: si CELYN_* y KERN_* definen lo mismo, gana CELYN_*", { timeout: 30000 }, async () => {
  const s = await startDaemon({ port: 7922, brand: "celyn", env: { KERN_MAX_BODY_BYTES: "1024" }, rawEnv: { KERN_MAX_BODY_BYTES: "10485760" } });
  try {
    const post = (body) => fetch(s.url + "/api/command", { method: "POST", headers: { "content-type": "application/json" }, body });
    assert.equal((await post("x".repeat(2048))).status, 413, "el límite de CELYN_ (1024) debe imponerse al de KERN_ (10 MiB)");
  } finally { await s.stop(); }
});

// ---- Regresiones de la revisión general ----
const editorText = (page, i) => page.evaluate((i) => [...window.kern.panels.values()][i].content.searchText(), i);
const openEditors = (page, files) => page.evaluate((files) => { window.kern.canvas.set(60, 60, 1); files.forEach((f, i) => { const p = window.kern.newPanel("editor", { path: f }, "e" + i); Object.assign(p.state, { x: i * 520, y: 0, w: 500, h: 360 }); p.layout(); }); }, files);

test("elegir Vim y recargar no impide abrir la app, y los atajos raros se ignoran", async () => {
  await withApp(async ({ page, act }) => {
    await act("Teclado del editor: Vim");
    await page.reload(); await page.waitForFunction(() => window.kern);
    assert.equal(await page.evaluate(() => localStorage.getItem("kern.keymode")), "vim");
    // valor antiguo, que dejaba la app sin arrancar: se migra
    await page.evaluate(() => { localStorage.removeItem("kern.keymode"); localStorage.setItem("kern.keys", "emacs"); });
    await page.reload(); await page.waitForFunction(() => window.kern);
    assert.deepEqual(await page.evaluate(() => [localStorage.getItem("kern.keymode"), localStorage.getItem("kern.keys")]), ["emacs", null]);
    await page.evaluate(() => localStorage.setItem("kern.keys", '{"notes":5,"terminal":"T"}'));
    await page.reload(); await page.waitForFunction(() => window.kern);
    await page.keyboard.press("Control+Shift+N");
    await page.waitForFunction(() => document.querySelectorAll(".panel").length === 1);
  });
});

test("editor: Ctrl+S guarda el que tiene el foco, no se pierden cambios sin guardar y respeta BOM y binarios", async () => {
  const dir = tempRepo(), f = (n) => `${dir}/${n}`;
  fs.writeFileSync(f("a.txt"), "\uFEFFA"); fs.writeFileSync(f("b.txt"), "B"); fs.writeFileSync(f("c.bin"), Buffer.from([65, 0, 255]));
  await withApp(async ({ page }) => {
    await openEditors(page, [f("a.txt"), f("b.txt")]);
    await page.waitForFunction(() => { const p = [...window.kern.panels.values()]; return p[0].content.searchText() === "A" && p[1].content.searchText() === "B"; });
    const type = async (i, t) => { await page.locator(".panel").nth(i).locator(".view-lines").click(); await page.keyboard.press("Control+End"); await page.keyboard.type(t); };
    await type(0, "1"); await page.keyboard.press("Control+s"); await page.waitForTimeout(700);
    assert.equal(fs.readFileSync(f("a.txt"), "utf8"), "\uFEFFA1"); assert.equal(fs.readFileSync(f("b.txt"), "utf8"), "B");
    await type(0, "2");
    await page.evaluate((p) => window.kern.newPanel("editor", { path: p }, "otra"), f("a.txt"));
    await page.locator("text=ya está abierto con cambios sin guardar").waitFor();
    assert.equal(await editorText(page, 0), "A12"); assert.equal(await editorText(page, 2), "A12");
    await page.evaluate((p) => window.kern.newPanel("editor", { path: p }, "bin"), f("c.bin"));
    await page.locator("text=solo para lectura").first().waitFor();
    await page.keyboard.press("Control+s"); await page.waitForTimeout(400);
    assert.deepEqual([...fs.readFileSync(f("c.bin"))], [65, 0, 255]);
  });
});

test("cambiar de layout guarda lo pendiente en el que se deja, y un layout dañado no se pisa", async () => {
  const dir = tempRepo();
  await withApp(async ({ page, act }) => {
    const name = await page.evaluate(() => localStorage.getItem("kern.layout"));
    await page.evaluate(async () => { await fetch("/api/layout/e2e-destino", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ panels: [], view: { x: 0, y: 0, zoom: 1 } }) }); });
    await openEditors(page, [`${dir}/f.txt`]);
    await page.waitForFunction(() => [...window.kern.panels.values()][0].content.searchText().startsWith("l1"));
    await page.locator(".panel .view-lines").click(); await page.keyboard.press("Control+Home"); await page.keyboard.type("BORRADOR ");
    await act("Cargar layout: e2e-destino"); await page.waitForFunction(() => !document.querySelector(".panel"));
    const read = (n) => page.evaluate(async (n) => (await (await fetch("/api/layout/" + n)).json()).panels.length, n);
    await page.waitForTimeout(500);
    assert.deepEqual([await read(name), await read("e2e-destino")], [1, 0]);
    await act("Cargar layout: " + name);
    await page.waitForFunction(() => [...window.kern.panels.values()][0]?.content.searchText().startsWith("BORRADOR"));
    // layout dañado
    const file = `${d.home}/layouts/e2e-destino.json`; fs.writeFileSync(file, "{ roto");
    await act("Cargar layout: e2e-destino"); await page.locator("text=No se pudo abrir el layout").first().waitFor();
    assert.equal(await page.locator(".panel").count(), 1);
    await page.evaluate(() => localStorage.setItem("kern.layout", "e2e-destino")); await page.reload(); await page.waitForFunction(() => window.kern);
    await page.evaluate(() => window.kern.newPanel("notes")); await page.waitForTimeout(600);
    assert.equal(fs.readFileSync(file, "utf8"), "{ roto");
    fs.rmSync(file);
  });
});

test("al reconectar no resucitan terminales cerradas y lo tecleado sin conexión llega", async () => {
  const s = await startDaemon({ port: 7842 });
  const app = await openApp(s.url);
  try {
    const { page } = app;
    await page.evaluate(() => { window.kern.newPanel("terminal", {}, "x"); }); await page.waitForTimeout(1200);
    const closed = await page.evaluate(() => [...window.kern.panels.values()][0].state.id);
    await page.locator(".panel button[aria-label^='Cerrar panel']").click();
    await page.evaluate(() => { window.kern.newPanel("terminal", {}, "y"); }); await page.waitForTimeout(1200);
    const created = [];
    page.on("websocket", (w) => w.on("framesent", (f) => { const m = JSON.parse(f.payload); if (m.type === "create") created.push(m.id); else if (m.type === "input") created.push("input"); }));
    const cut = new Promise((r) => page.once("websocket", r));
    await s.kill(); await page.waitForTimeout(400);
    await page.locator(".xterm").click(); await page.keyboard.type("echo tras-$((1+1))\n");
    s.restart(); await cut;
    await waitTerm(page, /tras-2/, 15000);
    assert.ok(created.length >= 2 && !created.some((id) => id.startsWith(closed)), created.join());
    assert.notEqual(created[0], "input", "la terminal se crea antes de enviarle lo tecleado");
    await page.waitForTimeout(1700); assert.equal(await page.locator("#conn-banner").count(), 0);
  } finally { await app.browser.close(); s.stop(); }
});

test(".env: guardar un cambio no toca las demás líneas; tareas y paleta no mezclan carpetas ni resultados", async () => {
  const dir = tempRepo(), dir2 = tempRepo();
  const env = `export A=1 # nota\r\nB='c"d'\r\nC="x\\"y"\r\nD=viejo\r\n`;
  fs.writeFileSync(`${dir}/.env`, env);
  await withApp(async ({ page, act }) => {
    await page.evaluate((dir) => window.kern.newPanel("env", { dir }, "env"), dir);
    await page.locator(".env-row[data-key='D'] .v").fill("C:\\nuevo dir");
    assert.equal(await page.locator(".env-row[data-key='A'] .v").inputValue(), "1");
    await page.locator(".panel .save").click(); await page.locator("text=.env guardado").waitFor();
    assert.equal(fs.readFileSync(`${dir}/.env`, "utf8"), env.replace("D=viejo", "D='C:\\nuevo dir'"));
    await page.evaluate((dir) => { window.kern.newPanel("tasks", { dir }, "tareas"); }, dir);
    const t = page.locator(".panel").nth(1); await page.waitForTimeout(400);
    await t.locator(".new").fill("solo de la primera"); await t.locator(".new").press("Enter");
    await t.locator(".dir").fill(dir2); await t.locator(".dir").press("Enter"); await page.waitForTimeout(700);
    const tasks = (x) => page.evaluate(async (x) => (await (await fetch("/api/tasks?dir=" + encodeURIComponent(x))).json()).tasks.map((y) => y.text), x);
    assert.deepEqual([await tasks(dir), await tasks(dir2)], [["solo de la primera"], []]);
    // Enter inmediato en la paleta ejecuta lo escrito
    await page.keyboard.press("Control+k"); await page.fill("#palette-input", "Nueva nota"); await page.keyboard.press("Enter");
    await page.waitForFunction(() => [...window.kern.panels.values()].some((p) => p.state.type === "notes"));
  });
});

test("macros en la app de escritorio (sin prompt nativo): graban y repiten las respuestas", async () => {
  await withApp(async ({ page, act }) => {
    await page.evaluate(() => { window.kernDesktop = { isDesktop: true, lan: { get: async () => ({ on: false }) }, onQuickCapture() {} }; });
    const answer = async (t) => { await page.locator(".kdlg-in").fill(t); await page.locator(".kdlg-ok").click(); await page.waitForTimeout(300); };
    await act("Macro: grabar"); await answer("esc");
    await act("Guardar snapshot"); await answer("uno-esc");
    await act("Macro: detener");
    const m = await page.evaluate(async () => (await (await fetch("/api/macros")).json()).esc);
    assert.deepEqual(m.map((x) => x.answers), [["uno-esc"]]);
    await act("Macro: ejecutar esc"); await page.waitForTimeout(500);
    assert.equal(await page.locator(".kdlg").count(), 0);
  });
});

test("editor: los cambios sin guardar sobreviven a recargar la página y se olvidan al guardar", async () => {
  const dir = tempRepo(), f = `${dir}/borrador.txt`, nuevo = `${dir}/nuevo.txt`;
  fs.writeFileSync(f, "base");
  await withApp(async ({ page }) => {
    const reload = async () => { await page.waitForTimeout(900); await page.reload(); await page.waitForFunction(() => window.kern?.panels.size); };
    const has = (i, t) => page.waitForFunction(([i, t]) => [...window.kern.panels.values()][i]?.content.searchText() === t, [i, t]);
    const type = async (i, t) => { await page.locator(".panel").nth(i).locator(".view-lines").click(); await page.keyboard.press("Control+End"); await page.keyboard.type(t); };
    const drafts = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("kern.draft:")).length);
    await openEditors(page, [f, nuevo]);
    await has(0, "base"); await page.waitForTimeout(1400); // la disposición ya está guardada: la recarga llega justo tras teclear
    await type(1, "nuevo"); await type(0, "+mio");
    await page.reload(); await page.waitForFunction(() => window.kern?.panels.size);
    await has(0, "base+mio"); await has(1, "nuevo");
    assert.equal(fs.readFileSync(f, "utf8"), "base", "recuperar no escribe en disco");
    // el archivo cambia por fuera: se avisa y Ctrl+Z enseña lo que hay en disco
    fs.writeFileSync(f, "otro");
    await reload(); await page.locator("text=ha cambiado en disco").first().waitFor(); await has(0, "base+mio");
    await page.locator(".panel").nth(0).locator(".view-lines").click(); await page.keyboard.press("Control+z"); await has(0, "otro");
    await type(0, "!"); await page.keyboard.press("Control+s"); await page.waitForTimeout(700);
    assert.equal(fs.readFileSync(f, "utf8"), "otro!");
    await type(1, "."); await page.keyboard.press("Control+s"); await page.waitForTimeout(700);
    assert.equal(fs.readFileSync(nuevo, "utf8"), "nuevo.");
    assert.equal(await drafts(), 0);
    // cerrar el panel descarta sus cambios, como hasta ahora
    await type(0, "x"); await page.waitForTimeout(600); assert.equal(await drafts(), 1);
    await page.evaluate(() => { const p = [...window.kern.panels.values()][0]; p.cb.onClose(p); }); await page.waitForTimeout(600);
    assert.equal(await drafts(), 0);
  });
});

test("celular: escanear el QR, aprobar con el mismo número, usar una terminal, volver solo y perder el acceso", { timeout: 90000 }, async () => {
  const { createRelay } = await import("../packages/relay/relay.mjs");
  const { devices } = await import("playwright");
  const relay = createRelay({ dist: path.join(ROOT, "packages/app/dist") });
  await new Promise((r) => relay.server.listen(7850, "127.0.0.1", r));
  const s = await startDaemon({ port: 7851 });
  const app = await openApp(s.url);
  try {
    const { page, act } = app, shot = (p, n) => process.env.CELYN_SHOTS ? p.screenshot({ path: `${process.env.CELYN_SHOTS}/${n}.png` }) : null;
    await act("Nueva terminal"); await page.waitForSelector(".xterm"); await page.waitForTimeout(600);
    await act("Conectar mi celular");
    const dlg = page.getByRole("dialog", { name: "Conectar mi celular" });
    await dlg.getByLabel("Dirección del puente").fill("http://ejemplo.com"); await dlg.getByRole("button", { name: "Activar" }).click();
    await dlg.locator("text=debe usar https").waitFor();
    await dlg.getByLabel("Dirección del puente").fill("http://127.0.0.1:7850"); await dlg.getByRole("button", { name: "Activar" }).click();
    await dlg.getByRole("button", { name: "Mostrar código QR" }).click();
    const url = await dlg.locator("img").getAttribute("data-url"); await shot(page, "pc-qr");
    assert.ok(url.startsWith("http://127.0.0.1:7850/#h="));

    const ctx = await app.browser.newContext({ ...devices["Pixel 7"] }), cel = await ctx.newPage(), errors = [];
    cel.on("pageerror", (e) => errors.push(String(e))); cel.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); }); cel.on("dialog", (d) => d.accept());
    await cel.goto(url);
    const code = (await cel.locator(".code").textContent()).trim(); await shot(cel, "cel-codigo");
    assert.equal(new URL(cel.url()).hash, "", "el secreto no se queda en la dirección");
    await dlg.locator(`text=${code}`).waitFor(); await shot(page, "pc-permitir");
    await dlg.getByRole("button", { name: "Permitir" }).click();
    await cel.locator("#drawer .open").first().waitFor(); await shot(cel, "cel-lista");
    const has = (re) => cel.waitForFunction((r) => new RegExp(r).test([...document.querySelectorAll("#term .xterm-rows")].map((e) => e.innerText).join("\n")), re.source, { timeout: 10000 });
    // la terminal que ya estaba abierta en la computadora
    await cel.locator("#drawer .open").first().click(); await cel.waitForTimeout(600);
    await cel.fill("#text", "echo MOVIL-$((6*7))"); await cel.getByRole("button", { name: "Enviar" }).click(); await has(/MOVIL-42/);
    await waitTerm(page, /MOVIL-42/);
    // Ctrl pegajoso y tecla de interrumpir
    await cel.fill("#text", "sleep 60; echo FIN"); await cel.getByRole("button", { name: "Enviar" }).click(); await cel.waitForTimeout(400);
    await cel.getByRole("button", { name: "Control: se aplica" }).click(); await cel.fill("#text", "c"); await cel.getByRole("button", { name: "Enviar" }).click();
    await has(/\^C/); await cel.fill("#text", "echo OTRA-$((1+1))"); await cel.getByRole("button", { name: "Enviar" }).click(); await has(/OTRA-2/); await shot(cel, "cel-terminal");
    // nueva desde el celular: aparece también en la computadora
    await dlg.getByRole("button", { name: "Cerrar" }).click(); const before = await app.panels();
    await cel.getByRole("button", { name: "Terminales" }).click(); await cel.getByRole("button", { name: "+ Terminal nueva" }).click();
    await page.waitForFunction((n) => document.querySelectorAll(".panel").length === n + 1, before);
    await cel.waitForTimeout(600); await cel.fill("#text", "echo NUEVA-$((2+3))"); await cel.getByRole("button", { name: "Enviar" }).click(); await has(/NUEVA-5/);
    // al recargar entra solo, sin QR y en la misma terminal
    await cel.reload(); await has(/NUEVA-5/);
    // quitar el acceso
    await act("Conectar mi celular"); await dlg.getByRole("button", { name: "Quitar acceso" }).click();
    await cel.locator("text=Este celular no tiene acceso").waitFor(); await shot(cel, "cel-sin-acceso");
    await cel.reload(); await cel.locator("text=Conecta tu computadora").waitFor();
    const { default: AxeSrc } = { default: fs.readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8") };
    await cel.evaluate(AxeSrc); assert.deepEqual(await cel.evaluate(async () => (await window.axe.run()).violations.filter((v) => ["serious", "critical"].includes(v.impact)).map((v) => v.id)), []);
    assert.deepEqual(errors, []); assert.deepEqual(app.errors, []);
  } finally { await app.browser.close(); await s.stop(); await relay.close(); }
});

test("barra de voz: las ondas y el texto siguen a la voz; dictar pide permiso, escribe y se inserta sin ejecutar nada", async () => {
  await withApp(async ({ page, act, panels }) => {
    await page.addInitScript(() => {
      window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
      Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { speak(u) { window.__u = u; }, cancel() {}, getVoices() { return []; }, addEventListener() {} } });
      window.SpeechRecognition = window.webkitSpeechRecognition = class {
        constructor() { window.__rec = this; window.__recs = (window.__recs ?? 0) + 1; }
        start() { this.on = true; } stop() { this.on = false; setTimeout(() => this.onend(), 20); }
        say(...parts) { this.onresult({ results: parts.map(([transcript, isFinal]) => Object.assign([{ transcript }], { isFinal })) }); }
      };
      navigator.mediaDevices && (navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error("sin micrófono")));
      localStorage.setItem("kern.voran.met", "1"); localStorage.setItem("kern.voran.summary", "0");
    });
    await page.reload(); await page.waitForFunction(() => window.kern);
    const bar = page.locator("#voran"), cap = () => page.locator(".vr-cap").textContent();
    const say = (t) => page.evaluate((t) => window.dispatchEvent(new CustomEvent("kern:say", { detail: { text: t, mood: "info" } })), t);
    // habla: ondas en marcha y texto a medias hasta que termina
    const long = "Los doce tests del proyecto pasaron sin ningún error y ya puedes subir los cambios";
    await say(long); await page.waitForFunction(() => document.querySelector("#voran.vr-speaking .vr-cap")?.textContent.length > 3);
    assert.notEqual(await page.locator(".vr-wave i").first().evaluate((e) => getComputedStyle(e).animationName), "none");
    const part = await cap(); assert.ok(long.startsWith(part) && part.length < long.length, part);
    assert.equal(await page.locator(".vr-bubble").textContent(), long, "el lector de pantalla lo recibe entero");
    await page.evaluate(() => window.__u.onend()); assert.equal(await cap(), long);
    assert.equal(await page.locator(".vr-wave i").first().evaluate((e) => getComputedStyle(e).animationName), "none");
    if (process.env.CELYN_SHOTS) await page.screenshot({ path: `${process.env.CELYN_SHOTS}/voz-1.png` });
    // dictar: avisa antes de usar el servicio del navegador; si no se acepta, no escucha
    await page.evaluate(() => window.kern.newPanel("terminal", {}, "consola")); await page.waitForTimeout(900);
    const mic = page.locator(".vr-mic");
    await page.evaluate(() => { window.__ask = []; window.confirm = (m) => { window.__ask.push(m); return window.__ask.length > 1; }; });
    await mic.click(); await page.waitForFunction(() => /envía el audio a su fabricante/.test(window.__ask[0]));
    await page.waitForTimeout(150); assert.equal(await page.evaluate(() => window.__recs ?? 0), 0);
    await mic.click(); await page.waitForFunction(() => window.__rec?.on);
    assert.equal(await mic.getAttribute("aria-pressed"), "true");
    await page.evaluate(() => window.__rec.say(["echo hola", true], [" mun", false])); assert.equal(await page.inputValue(".vr-text"), "echo hola mun");
    if (process.env.CELYN_SHOTS) await page.screenshot({ path: `${process.env.CELYN_SHOTS}/voz-2.png` });
    await page.evaluate(() => window.__rec.say(["echo hola", true], [" mundo\n", true])); await mic.click();
    await page.waitForFunction(() => document.querySelector(".vr-mic").getAttribute("aria-pressed") === "false");
    assert.equal(await page.inputValue(".vr-text"), "echo hola mundo", "se puede corregir antes de insertar");
    await page.locator(".vr-send").click(); await waitTerm(page, /echo hola mundo/);
    await page.waitForTimeout(500); assert.equal(await page.evaluate(() => /^hola mundo/m.test(document.querySelector(".xterm-rows").innerText)), false, "no se ejecuta solo");
    // descartar; lo que llegue tarde se ignora
    await mic.click(); await page.waitForFunction(() => window.__recs === 2); await page.evaluate(() => window.__rec.say(["no quiero esto", true]));
    await page.locator(".vr-x").click(); await page.evaluate(() => window.__rec.say(["no quiero esto", true])); await page.waitForTimeout(100);
    assert.equal(await page.locator(".vr-form").isHidden(), true);
    // error entendible
    await mic.click(); await page.waitForFunction(() => window.__recs === 3); await page.evaluate(() => { window.__rec.onerror({ error: "not-allowed" }); window.__rec.onend(); });
    assert.match(await page.locator(".vr-bubble").textContent(), /permisos/);
    // sin un panel que admita texto, va a una nota nueva
    await page.locator(".panel .panel-title button").click(); await page.waitForFunction(() => !document.querySelector(".panel"));
    await act("Dictar con la voz"); await page.waitForFunction(() => window.__recs === 4); await page.evaluate(() => { window.__rec.say(["comprar pan", true]); window.__rec.stop(); });
    await page.locator(".vr-text").press("Enter"); await page.waitForFunction(() => document.querySelector(".notes-area")?.value === "comprar pan"); assert.equal(await panels(), 1);
    assert.equal(await bar.isVisible(), true);
  });
});

test("voz con agentes: se le dicta la tarea, se lee su resumen, se le sigue hablando y nunca se responde a un permiso", { timeout: 90000 }, async () => {
  const repo = tempRepo();
  // agente falso: repite lo que recibe (como hacen los de verdad), trabaja y contesta
  const cmd = `echo "TAREA: $KERN_PROMPT"; echo cambio >> f.txt; sleep 1; echo; echo "CELYN_VOZ: Cambié el archivo que pediste."; echo; while read -r l; do echo; if [[ "$l" == *borra* ]]; then echo "Borrar? (y/n)"; read -r r; echo "RESPUESTA=[$r]"; else echo "oído"; echo; echo "CELYN_VOZ: Hecho por segunda vez."; echo; fi; done`;
  await withApp(async ({ page, act, answers }) => {
    await page.addInitScript(([repo, cmd]) => {
      window.__spoken = [];
      window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
      Object.defineProperty(window, "speechSynthesis", { configurable: true, value: { speak(u) { window.__spoken.push(u.text); setTimeout(() => u.onend(), 30); }, cancel() {}, getVoices() { return []; }, addEventListener() {} } });
      window.SpeechRecognition = window.webkitSpeechRecognition = class { constructor() { window.__rec = this; } start() { this.on = true; } stop() { this.on = false; setTimeout(() => this.onend(), 10); } };
      for (const [k, v] of Object.entries({ "kern.voran.met": "1", "kern.voran.summary": "0", "kern.voran.cloud": "1", "kern.repo": repo, "kern.agent.preset": cmd, "kern.agent.role": "libre" })) localStorage.setItem(k, v);
    }, [repo, cmd]);
    await page.reload(); await page.waitForFunction(() => window.kern);
    const dictate = async (t) => { await page.waitForFunction(() => window.__rec?.on); await page.evaluate((t) => { window.__rec.onresult({ results: [Object.assign([{ transcript: t }], { isFinal: true })] }); }, t); };
    const spoken = (re) => page.waitForFunction((r) => window.__spoken.some((t) => new RegExp(r).test(t)), re.source, { timeout: 20000 });
    await act("Hablar con un agente"); await dictate("cambia el archivo");
    assert.match(await page.locator(".vr-to option:checked").innerText(), /^Agente nuevo en kern-repo/); assert.equal(await page.locator(".vr-send").innerText(), "Lanzar");
    assert.equal(await page.locator(".panel").count(), 0, "no se lanza nada hasta confirmarlo");
    await page.locator(".vr-send").click();
    await page.waitForSelector(".ag-status"); await spoken(/: Cambié el archivo que pediste\.$/);
    assert.equal(await page.evaluate(() => window.__spoken.length), 1, "lee el resumen, no la petición");
    // seguir hablando: el agente enfocado es el destino
    await page.locator(".vr-mic").click(); await dictate("otra cosa"); assert.equal(await page.locator(".vr-send").innerText(), "Enviar");
    if (process.env.CELYN_SHOTS) await page.screenshot({ path: `${process.env.CELYN_SHOTS}/voz-agente.png` });
    await page.locator(".vr-send").click(); await spoken(/: Hecho por segunda vez\.$/);
    // pide permiso: avisa, y lo que se dicte no se envía ni se pierde
    await page.locator(".vr-mic").click(); await dictate("borra todo"); await page.locator(".vr-send").click(); await spoken(/te pide permiso/);
    await page.locator(".vr-mic").click(); await dictate("sí"); await page.locator(".vr-send").click();
    await page.waitForFunction(() => /está pidiendo permiso/.test(document.querySelector(".vr-bubble").textContent));
    assert.equal(await page.inputValue(".vr-text"), "sí"); await page.waitForTimeout(600);
    assert.equal(await page.evaluate(() => document.querySelector(".ag-term .xterm-rows").innerText.includes("RESPUESTA")), false);
    if (process.env.CELYN_SHOTS) await page.screenshot({ path: `${process.env.CELYN_SHOTS}/voz-permiso.png` });
    await page.locator(".vr-x").click();
    assert.equal(answers.length, 0);
  });
});
