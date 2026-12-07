import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import { startDaemon, openApp, tempRepo, waitTerm, termText } from "./helpers.mjs";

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
    await page.waitForFunction(() => document.querySelector(".ag-status")?.textContent.includes("esperando"), null, { timeout: 15000 });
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

test("seguridad: con token todo exige autenticación y los secretos no se devuelven", async () => {
  const s = await startDaemon({ port: 7811, token: "tok123" });
  try {
    assert.equal((await fetch(s.url + "/api/layouts")).status, 401);
    assert.equal((await fetch(s.url + "/api/layouts?token=mal")).status, 401);
    const h = { authorization: "Bearer tok123", "content-type": "application/json" };
    assert.equal((await fetch(s.url + "/api/layouts", { headers: h })).status, 200);
    await fetch(s.url + "/api/secrets", { method: "PUT", headers: h, body: JSON.stringify({ key: "linear_key", value: "SECRETO" }) });
    const txt = await (await fetch(s.url + "/api/secrets", { headers: h })).text();
    assert.ok(!txt.includes("SECRETO"));
    assert.deepEqual(JSON.parse(txt).configured, ["linear_key"]);
    const audit = await (await fetch(s.url + "/api/audit", { headers: h })).json();
    assert.ok(audit.events.some((e) => e.event === "auth.fail"));
  } finally { s.stop(); }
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
      await app.page.waitForFunction(() => document.body.innerText.includes("Merge requests (1)") && document.body.innerText.includes("🔴 #5"));
      assert.deepEqual(app.errors, []);
    } finally { await app.browser.close(); }
  } finally { s.stop(); mock.close(); }
});

test("estilo: bienvenida con saludo, menú ☰ (paneles, crear, ir a) y tema claro/oscuro persistente", async () => {
  await withApp(async ({ page, act, panels }) => {
    assert.match(await page.locator("#greeting").innerText(), /Buen/);
    assert.ok((await page.locator("#empty-chips button").count()) >= 3, "botones rápidos en la bienvenida");
    // ☰ abre la barra lateral; su botón "Terminal" crea un panel
    await page.click("#menu-btn");
    await page.waitForSelector("body.sb-open #sidebar .sb-grid button");
    await page.locator("#sidebar .sb-grid button", { hasText: "Nota" }).click();
    await page.waitForFunction(() => document.querySelectorAll(".panel").length === 1);
    assert.equal(await page.evaluate(() => document.body.classList.contains("sb-open")), false, "la barra se cierra al elegir");
    // aparece en "Paneles abiertos"; clic en la lista lo enfoca
    await act("Nuevo cliente HTTP");
    await page.keyboard.press("Control+b");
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
    // 2) estado: detecta scripts y marca 🟢/🔴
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
