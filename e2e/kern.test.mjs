import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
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
