// Regresiones de la revisión general: datos que no se pierden, rutas con acentos, salidas largas y peticiones hostiles
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "kern-rob-"));
process.env.KERN_HOME = HOME;
process.env.KERN_VAULT_KEY = Buffer.alloc(32, 7).toString("base64"); // clave de prueba
const { atomicPrivateWrite: writeAtomic, locked, readJsonFile: readJson } = await import("./atomic.js");
const { saveTasks, loadTasks } = await import("./tasks.js");
const { addTime } = await import("./timelog.js");
const { gitlabAuth, notify, setSecret, secret, setGitlabSession, gitlabToken } = await import("./integrations.js");
const { makeRawRecorder, clearHistory, exportSession, HISTORY_DIR } = await import("./history.js");
const { loadHooks, HOOKS_FILE } = await import("./tools.js");
const { searchFiles, replaceFiles, undoReplace } = await import("./search.js");
const { saveLayout, loadLayout, listLayouts } = await import("./layouts.js");
const git = await import("./gitops.js");
const { runCheck } = await import("./project.js");
const { parseEslintJson, parseTestText, parseVitestJson } = await import("./diagnostics.js");
const { wholeUtf8, readLog } = await import("./logs.js");
const { makeStreamRedactor } = await import("./redact.js");
const { PtyManager } = await import("./pty.js");
const { AgentManager } = await import("./agents.js");

const tmp = (p = "x-") => fs.mkdtempSync(path.join(os.tmpdir(), "kern-rob-" + p));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (f: () => Promise<boolean> | boolean, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await sleep(40); } return false; };
const nodeRun = (code: string) => { const d = tmp(); fs.writeFileSync(path.join(d, "a.cjs"), code); return { d, cmd: `node a.cjs` }; };
function repo() {
  const d = tmp("git-");
  const g = (...a: string[]) => execFileSync("git", a, { cwd: d, stdio: "pipe" }).toString();
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@t.t"); g("config", "user.name", "t"); g("config", "core.autocrlf", "false");
  return { d, g };
}

describe("archivos de datos", () => {
  it("las operaciones simultáneas sobre un mismo archivo no se pisan", async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => saveTasks("/p" + i, [{ id: "a", text: "t" + i }])));
    for (let i = 0; i < 20; i++) expect((await loadTasks("/p" + i))[0]?.text).toBe("t" + i);
    const r = await Promise.all(Array.from({ length: 20 }, () => addTime("/q", 1)));
    expect(Math.max(...r)).toBe(20);
  });
  it("un archivo dañado da error y no se sobrescribe", async () => {
    const f = path.join(HOME, "tasks.json"), bueno = fs.readFileSync(f, "utf8");
    fs.writeFileSync(f, bueno.slice(0, 40));
    await expect(saveTasks("/nuevo", [{ id: "a", text: "x" }])).rejects.toThrow(/dañado/);
    expect(fs.readFileSync(f, "utf8")).toBe(bueno.slice(0, 40));
    fs.writeFileSync(f, bueno);
  });
  it("escribe de forma atómica, sin dejar temporales y sin romper enlaces simbólicos", async () => {
    const d = tmp(), f = path.join(d, "a.json");
    await writeAtomic(f, "1"); await writeAtomic(f, "2");
    expect(fs.readdirSync(d)).toEqual(["a.json"]);
    expect(await readJson(path.join(d, "no"), { x: 1 })).toEqual({ x: 1 });
    if (process.platform !== "win32") { fs.symlinkSync(f, path.join(d, "l")); await writeAtomic(path.join(d, "l"), "3"); expect(fs.readFileSync(f, "utf8")).toBe("3"); expect(fs.lstatSync(path.join(d, "l")).isSymbolicLink()).toBe(true); }
    await locked(f, async () => { throw new Error("x"); }).catch(() => {});
    expect(await locked(f, async () => 7)).toBe(7);
  });
  it("un hooks.json a medio editar no se reemplaza por el ejemplo", async () => {
    fs.writeFileSync(HOOKS_FILE, "[{ roto");
    expect(await loadHooks()).toEqual([]);
    expect(fs.readFileSync(HOOKS_FILE, "utf8")).toBe("[{ roto");
    fs.writeFileSync(HOOKS_FILE, '[null, {"event":"agent.done"}]');
    expect(await loadHooks()).toEqual([{ event: "agent.done" }]);
  });
});

describe("cuentas y avisos", () => {
  it("los tokens de sesión de GitLab van como Bearer y los personales en PRIVATE-TOKEN", () => {
    expect(gitlabAuth("a".repeat(64))).toEqual({ authorization: "Bearer " + "a".repeat(64) });
    expect(gitlabAuth("glpat-abc")).toEqual({ "private-token": "glpat-abc" });
    expect(gitlabAuth("")).toEqual({});
  });
  it("si Slack falla, a Discord le llega igual", async () => {
    const real = globalThis.fetch, urls: string[] = [];
    process.env.SLACK_WEBHOOK_URL = "https://slack.test"; process.env.DISCORD_WEBHOOK_URL = "https://discord.test";
    globalThis.fetch = (async (u: string) => { urls.push(u); return new Response("", { status: u.includes("slack") ? 500 : 204 }); }) as any;
    try { await expect(notify("hola")).rejects.toThrow(/slack: 500.*discord/); } finally { globalThis.fetch = real; delete process.env.SLACK_WEBHOOK_URL; delete process.env.DISCORD_WEBHOOK_URL; }
    expect(urls).toHaveLength(2);
  });
});

describe("historial", () => {
  const all = (id: string) => ["1.jsonl", "jsonl"].flatMap((e) => { try { return fs.readFileSync(path.join(HISTORY_DIR, `${id}.${e}`), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l).d as string); } catch { return []; } });
  it("al rotar no pierde fragmentos", async () => {
    const r = makeRawRecorder("rota", 6000);
    for (let i = 0; i < 100; i++) { r.write(`linea-${i} ${"x".repeat(40)}\n`); if (i % 10 === 0) await sleep(5); }
    r.end();
    await until(() => all("rota").at(-1)?.startsWith("linea-99") ?? false);
    const got = all("rota").map((d) => Number(/linea-(\d+)/.exec(d)![1]));
    expect(got.at(-1)).toBe(99);
    expect(got).toEqual(Array.from({ length: got.length }, (_, i) => 100 - got.length + i)); // sin huecos ni desorden
    expect(fs.existsSync(path.join(HISTORY_DIR, "rota.1.jsonl"))).toBe(true);
  });
  it("tras borrarlo, una terminal abierta sigue grabando", async () => {
    const r = makeRawRecorder("viva");
    r.write("antes\n"); await until(() => all("viva").length === 1);
    await clearHistory("viva");
    r.write("después\n"); await until(() => all("viva").length === 1);
    expect(await exportSession("viva", "txt")).toMatch(/después/);
  });
});

describe("git", () => {
  it("rutas con acentos, espacios, flechas y corchetes: estado, preparar, diff, renombrar y descartar", async () => {
    const { d, g } = repo();
    for (const f of ["año nuevo.txt", "i.txt", "[id].txt"]) fs.writeFileSync(path.join(d, f), "uno\n");
    g("add", "."); g("commit", "-qm", "x");
    for (const f of ["año nuevo.txt", "i.txt", "[id].txt"]) fs.writeFileSync(path.join(d, f), "dos\n");
    const flecha = process.platform === "win32" ? "a - b.txt" : "a -> b.txt"; // Windows no admite «>» en nombres
    fs.writeFileSync(path.join(d, flecha), "nuevo\n");
    const st = await git.status(d);
    expect(st.files.map((f) => f.path).sort()).toEqual(["[id].txt", flecha, "año nuevo.txt", "i.txt"].sort());
    expect(await git.fileDiff(d, "año nuevo.txt", false, false)).toContain("+dos");
    expect(await git.fileDiff(d, flecha, false, true)).toMatch(/^diff --git[\s\S]*\+nuevo/);
    await git.discard(d, "[id].txt", false); // literal: no debe descartar también i.txt
    expect(fs.readFileSync(path.join(d, "i.txt"), "utf8")).toBe("dos\n");
    await git.stage(d, ["año nuevo.txt"]);
    expect((await git.status(d)).files.find((f) => f.path === "año nuevo.txt")!.staged).toBe(true);
    await git.commit(d, "y");
    g("mv", "año nuevo.txt", "niño.txt");
    const mv = (await git.status(d)).files.find((f) => f.x === "R")!;
    expect([mv.path, mv.from]).toEqual(["niño.txt", "año nuevo.txt"]);
    await git.unstage(d, [mv.path, mv.from!]);
    expect((await git.status(d)).files.some((f) => f.staged)).toBe(false);
  });
  it("ramas con acentos o #, remotos con otro nombre y ajustes de color o prefijos del usuario", async () => {
    const { d, g } = repo(); const o = tmp("bare-");
    fs.writeFileSync(path.join(d, "f"), "1\n"); g("add", "."); g("commit", "-qm", "x");
    execFileSync("git", ["init", "-q", "--bare", o]); g("remote", "add", "upstream", o); g("push", "-q", "upstream", "main"); g("fetch", "-q", "upstream");
    await git.createBranch(d, "corrección/#12");
    expect((await git.status(d)).branch).toBe("corrección/#12");
    const b = await git.branches(d);
    expect(b.find((x) => x.name === "upstream/main")?.remote).toBe(true);
    expect(b.find((x) => x.name === "corrección/#12")?.remote).toBe(false);
    g("config", "color.ui", "always"); g("config", "diff.noprefix", "true");
    fs.writeFileSync(path.join(d, "f"), "2\n");
    expect(await git.fileDiff(d, "f", false, false)).toMatch(/^diff --git a\/f b\/f/);
    expect(() => git.safeRef("--orden")).toThrow(); expect(() => git.safeRef("a..b")).toThrow(); expect(() => git.safeRef("a b")).toThrow();
  });
  it("quitar un archivo inexistente de los preparados no deja un borrado", async () => {
    const { d, g } = repo();
    fs.writeFileSync(path.join(d, "f"), "1\n"); g("add", "."); g("commit", "-qm", "x");
    fs.writeFileSync(path.join(d, ".git", "index.lock"), ""); // otra operación de git en marcha
    await expect(git.unstage(d, ["f"])).rejects.toThrow();
    fs.rmSync(path.join(d, ".git", "index.lock"));
    expect(g("status", "--porcelain")).toBe("");
  });
  it("comparar ramas con nombres renombrados y con acentos", async () => {
    const { d, g } = repo();
    fs.writeFileSync(path.join(d, "viñeta.txt"), "contenido largo\n".repeat(5)); g("add", "."); g("commit", "-qm", "x"); g("checkout", "-qb", "b");
    g("mv", "viñeta.txt", "señal.txt"); fs.writeFileSync(path.join(d, "ñ"), "1"); g("add", "."); g("commit", "-qm", "y");
    expect(await git.changedBetween(d, "main", "b")).toEqual(expect.arrayContaining([{ status: "R", path: "señal.txt", from: "viñeta.txt" }, { status: "A", path: "ñ", from: undefined }]));
  });
  it("un agente no puede usar ids ni rutas que salgan de su carpeta", async () => {
    const m = new AgentManager(new PtyManager({ history: false }));
    await expect(m.create({ id: "../fuera", repo: "/" })).rejects.toThrow(/no válido/);
    m.agents.set("a", { id: "a", worktree: tmp() } as any);
    await expect(m.hunk("a", "reject", "", "../../x", true)).rejects.toThrow(/Ruta/);
  });
});

describe("comandos e informes", () => {
  it("no corta el informe ni parte las letras, y no se cuelga si el comando lee la entrada", async () => {
    const { d, cmd } = nodeRun(`process.stdin.resume(); process.stdin.on("end", () => { process.stderr.write("aviso {"); process.stdout.write("ñ€".repeat(100000)); });`);
    const r = await runCheck(d, cmd, 20_000, 10_000_000);
    expect(r.timedOut).toBe(false);
    expect(r.stdout).toBe("ñ€".repeat(100000));
    expect((await runCheck(d, cmd, 20_000)).output.length).toBeLessThanOrEqual(8000);
  });
  it("lee el JSON de ESLint, go test y cargo test", () => {
    const root = path.resolve("/p");
    expect(parseEslintJson("ruido\n" + JSON.stringify([{ filePath: path.join(root, "src", "a.js"), messages: [{ line: 2, column: 3, severity: 2, message: "mal", ruleId: "no-x" }, { line: 1, column: 1, severity: 1, message: "ojo" }] }]), root))
      .toEqual([{ file: "src/a.js", line: 2, col: 3, severity: "error", message: "mal (no-x)", source: "eslint" }, { file: "src/a.js", line: 1, col: 1, severity: "warning", message: "ojo", source: "eslint" }]);
    expect(parseTestText("--- PASS: TestA (0.10s)\n    --- FAIL: TestB/caso (0.00s)\ntest suma::va ... ok\ntest suma::mal ... FAILED").map((t) => [t.name, t.status])).toEqual([["TestA", "pass"], ["TestB/caso", "fail"], ["suma::va", "pass"], ["suma::mal", "fail"]]);
    expect(parseVitestJson('log { raro }\n{"numTotalTestSuites":1,"testResults":[{"name":"a","assertionResults":[{"fullName":"x","status":"passed"}]}]}')).toHaveLength(1);
  });
  it("los logs no parten una letra de varios bytes", async () => {
    const f = path.join(tmp(), "l.log"), b = Buffer.from("año");
    fs.writeFileSync(f, b.subarray(0, 2));
    const a = await readLog(f, 0); fs.writeFileSync(f, b);
    expect(a.text + (await readLog(f, a.offset)).text).toBe("año");
    expect(wholeUtf8(Buffer.from("€"))).toBe(3); expect(wholeUtf8(Buffer.from("€").subarray(0, 2))).toBe(0);
  });
});

describe("buscar y reemplazar", () => {
  it("cambia lo mismo que enseña: por líneas, con CRLF y grupos; y se deshace", async () => {
    const d = tmp(); fs.mkdirSync(path.join(d, ".github"));
    fs.writeFileSync(path.join(d, "a.txt"), "foo\r\nbar foo\r\nfoo\r\n"); fs.writeFileSync(path.join(d, ".github", "ci.yml"), "foo\n");
    const s = await searchFiles(d, "^(foo)$", { regex: true });
    expect(s.matches.map((m) => `${m.file}:${m.line}`)).toEqual([".github/ci.yml:1", "a.txt:1", "a.txt:3"]);
    const r = await replaceFiles(d, "^(foo)$", "<$1$2$$>", { regex: true }, ["a.txt"]);
    expect(r.replacements).toBe(2);
    expect(fs.readFileSync(path.join(d, "a.txt"), "utf8")).toBe("<foo$2$>\r\nbar foo\r\n<foo$2$>\r\n");
    await undoReplace();
    expect(fs.readFileSync(path.join(d, "a.txt"), "utf8")).toBe("foo\r\nbar foo\r\nfoo\r\n");
  });
  it("no toca nada si alguna ruta es inválida y respeta los archivos que no son UTF-8", async () => {
    const d = tmp(), latin = Buffer.from("a\xf1o foo", "latin1");
    fs.writeFileSync(path.join(d, "a.txt"), "foo"); fs.writeFileSync(path.join(d, "l.txt"), latin);
    await expect(replaceFiles(d, "foo", "x", {}, ["a.txt", "../fuera.txt"])).rejects.toThrow(/fuera/);
    expect(fs.readFileSync(path.join(d, "a.txt"), "utf8")).toBe("foo");
    expect((await replaceFiles(d, "foo", "x", {}, ["a.txt", "l.txt"])).skipped).toBe(1);
    expect(fs.readFileSync(path.join(d, "l.txt")).equals(latin)).toBe(true);
  });
});

describe("terminales y tachado", () => {
  it("cerrar y volver a crear con el mismo id da una terminal nueva que sigue viva", async () => {
    const m = new PtyManager({ history: false });
    const a = m.create("x"); m.kill("x"); const b = m.create("x");
    expect(b).not.toBe(a);
    await until(() => a.exited);
    expect(m.get("x")).toBe(b);
    m.killAll();
  }, 15_000);
  it("una clave privada con el encabezado partido y una pausa no se cuela", async () => {
    let out = ""; const r = makeStreamRedactor((s) => (out += s), 20);
    r.push("-----BEGIN RSA PRI"); await sleep(80); r.push("VATE KEY-----\nMIIsecreto\n"); r.push("-----END RSA PRIVATE KEY-----\nfin\n"); await sleep(60);
    expect(out).not.toContain("MIIsecreto"); expect(out).toContain("fin");
    out = ""; r.push("-----HOLA"); expect(await until(() => out === "-----HOLA", 3000)).toBe(true); // un texto normal acaba saliendo
  });
});

describe("daemon", () => {
  const port = 8900 + Math.floor(Math.random() * 600), base = `http://127.0.0.1:${port}`;
  const here = path.dirname(fileURLToPath(import.meta.url)), tsx = path.join(path.dirname(createRequire(import.meta.url).resolve("tsx/package.json")), "dist/cli.mjs");
  const env = (e = {}) => ({ ...process.env, KERN_HOME: tmp("home-"), KERN_PORT: String(port), KERN_HOST: "127.0.0.1", KERN_TOKEN: "", KERN_NO_BACKUP: "1", KERN_NO_KEYCHAIN: "1", ...e });
  const alive = () => fetch(base + "/api/info").then((r) => r.ok, () => false);
  const put = (f: string, body: string) => fetch(`${base}/api/file?path=${encodeURIComponent(f)}`, { method: "PUT", headers: { "content-type": "application/json" }, body });
  let p: ChildProcess;
  beforeAll(async () => { p = spawn(process.execPath, [tsx, path.join(here, "index.ts")], { env: env(), stdio: "ignore" }); await until(alive, 15_000); }, 20_000);
  afterAll(() => { p.kill(); });

  it("una dirección imposible no lo tumba", async () => {
    const res = await new Promise<string>((ok) => { let t = ""; const s = net.connect(port, "127.0.0.1", () => s.write(`GET // HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`)); s.on("data", (d) => (t += d)); s.on("close", () => ok(t)); s.on("error", () => ok(t)); });
    expect(res).toMatch(/^HTTP\/1\.1 400/);
    expect(await alive()).toBe(true);
  });
  it("una petición sin contenido no vacía el archivo; un binario se marca", async () => {
    const f = path.join(tmp(), "a.txt"); fs.writeFileSync(f, "importante");
    expect((await put(f, "{}")).status).toBe(400); expect((await put(f, "roto")).status).toBe(400);
    expect(fs.readFileSync(f, "utf8")).toBe("importante");
    fs.writeFileSync(f, Buffer.from([1, 0, 255]));
    expect((await (await fetch(`${base}/api/file?path=${encodeURIComponent(f)}`)).json() as any).lossy).toBe(true);
  });
  it("SQL: comentarios, VALUES, RETURNING, varias sentencias, enteros grandes y tabla vacía", async (t) => {
    if (!process.getBuiltinModule?.("node:sqlite")) return t.skip();
    const db = path.join(tmp(), "a.db");
    const q = async (query: string): Promise<any> => (await fetch(base + "/api/sql", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ db, query }) })).json();
    expect((await q("-- crea\nCREATE TABLE t(a, b); INSERT INTO t VALUES(1,'x'); INSERT INTO t VALUES(2,'y'); -- fin")).changes).toBe(2);
    expect((await q("/* c */ SELECT * FROM t")).total).toBe(2);
    expect((await q("VALUES (9007199254740993)")).rows[0].column1).toBe("9007199254740993");
    expect((await q("INSERT INTO t VALUES(3,'z') RETURNING a")).rows).toEqual([{ a: 3 }]);
    expect((await q("SELECT 1 AS n, x'ff' AS b")).rows).toEqual([{ n: 1, b: "0xff" }]);
    expect((await q("-- nada")).error).toBeTruthy(); expect((await q("SELEC")).error).toMatch(/syntax/);
  });
  it("al terminar una terminal se puede recrear con el mismo id y se ve su salida", async () => {
    const w = new WebSocket(`ws://127.0.0.1:${port}/ws`); let out = "", exits = 0;
    w.on("message", (d) => { const m = JSON.parse(String(d)); if (m.type === "output") out += m.data; if (m.type === "exit") exits++; });
    await new Promise((r) => w.once("open", r));
    const tx = (o: object) => w.send(JSON.stringify({ id: "r1", ...o }));
    tx({ type: "create", cols: 80, rows: 24 }); await sleep(800); tx({ type: "input", data: "exit\r" });
    expect(await until(() => exits === 1)).toBe(true);
    out = ""; tx({ type: "create", cols: 80, rows: 24 }); await sleep(800); tx({ type: "input", data: "echo re-$((40+2))\r" });
    if (process.platform !== "win32") expect(await until(() => out.includes("re-42"))).toBe(true); else expect(await until(() => out.length > 0)).toBe(true);
    tx({ type: "kill" }); w.close();
  }, 25_000);
  it("no arranca en la red sin clave, y avisa si el puerto está ocupado", () => {
    const run = (e: object) => spawnSync(process.execPath, [tsx, path.join(here, "index.ts")], { env: env(e), encoding: "utf8", timeout: 15_000 });
    const a = run({ KERN_HOST: "0.0.0.0", KERN_PORT: String(port + 700) });
    expect(a.status).not.toBe(0); expect(a.stderr).toMatch(/KERN_TOKEN/);
    const b = run({});
    expect(b.status).toBe(1); expect(b.stderr).toMatch(/ya está en uso/);
  }, 35_000);
});

describe("nombres de layout", () => {
  const L = (n: number) => ({ panels: [], n });
  it("los que solo difieren en acentos o espacios no comparten archivo", async () => {
    const names = ["diseño", "diseno", "dise_o", "mi plan", "mi_plan", "日本", "../fuera", "100%"];
    for (const [i, n] of names.entries()) await saveLayout(n, L(i));
    for (const [i, n] of names.entries()) expect(await loadLayout(n)).toEqual(L(i));
    expect(await listLayouts()).toEqual(expect.arrayContaining(names));
    expect(fs.existsSync(path.join(HOME, "fuera.json"))).toBe(false);
    expect(await loadLayout("disen\u0303o")).toEqual(L(0)); // la misma ñ escrita como hace macOS
  });
  it("uno guardado por una versión anterior se sigue abriendo y no se borra", async () => {
    fs.writeFileSync(path.join(HOME, "layouts", "caf_.json"), JSON.stringify(L(50)));
    expect(await loadLayout("café")).toEqual(L(50));
    await saveLayout("café", L(51));
    expect(await loadLayout("café")).toEqual(L(51));
    expect(await loadLayout("caf_")).toEqual(L(50));
  });
});

describe("búsqueda con expresiones costosas", () => {
  it("se corta con un aviso, sin bloquear el resto del programa ni tocar archivos", async () => {
    const d = tmp("re-"), line = "a".repeat(40) + "!";
    fs.writeFileSync(path.join(d, "a.txt"), line);
    let ticks = 0; const t = setInterval(() => ticks++, 50);
    await expect(searchFiles(d, "^(a+)+$", { regex: true })).rejects.toThrow(/tarda demasiado en a\.txt/);
    await expect(replaceFiles(d, "^(a+)+$", "x", { regex: true }, ["a.txt"])).rejects.toThrow(/tarda demasiado/);
    clearInterval(t);
    expect(ticks).toBeGreaterThan(20);
    expect(fs.readFileSync(path.join(d, "a.txt"), "utf8")).toBe(line);
    await expect(searchFiles(d, "(", { regex: true })).rejects.toThrow(/regular expression/i);
  }, 20_000);
});

describe("sesión de GitLab", () => {
  let srv: http.Server, base = "", calls: URLSearchParams[] = [], reply: (n: number) => [number, unknown];
  const T = (c: string) => c.repeat(64), soon = () => Date.now() + 1000;
  beforeAll(async () => {
    delete process.env.GITLAB_TOKEN;
    srv = http.createServer((q, r) => { let b = ""; q.on("data", (c) => (b += c)); q.on("end", () => { calls.push(new URLSearchParams(b)); const [code, j] = reply(calls.length); r.writeHead(code); r.end(JSON.stringify(j)); }); });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    base = `http://127.0.0.1:${(srv.address() as net.AddressInfo).port}`;
    process.env.KERN_GITLAB_API = base;
  });
  afterAll(() => { srv.close(); delete process.env.KERN_GITLAB_API; });
  const start = async (expires: number) => { calls = []; await setGitlabSession(T("a"), { refresh: "r1", expires, base, clientId: "cid" }); };

  it("se renueva una sola vez aunque haya varias peticiones a la vez, y guarda la siguiente renovación", async () => {
    reply = () => [200, { access_token: T("b"), refresh_token: "r2", expires_in: 7200 }];
    await start(soon());
    expect(await Promise.all([gitlabToken(), gitlabToken(), gitlabToken()])).toEqual([T("b"), T("b"), T("b")]);
    expect(calls.length).toBe(1);
    expect(Object.fromEntries(calls[0])).toEqual({ grant_type: "refresh_token", refresh_token: "r1", client_id: "cid" });
    expect(await gitlabToken()).toBe(T("b")); expect(calls.length).toBe(1);
    expect(JSON.parse(await secret("gitlab_oauth")).refresh).toBe("r2");
    expect(fs.readFileSync(path.join(HOME, "secrets.json"), "utf8")).not.toContain("r2\"");
  });
  it("si ya no se puede renovar, pide volver a iniciar sesión", async () => {
    reply = () => [400, { error: "invalid_grant" }];
    await start(Date.now() - 1000);
    await expect(gitlabToken()).rejects.toThrow(/vuelve a iniciar sesión/);
  });
  it("un token puesto a mano no se renueva, y la interfaz no puede escribir la renovación", async () => {
    await start(soon());
    await setSecret("gitlab_token", "glpat-manual");
    expect(await gitlabToken()).toBe("glpat-manual");
    expect(calls.length).toBe(0); expect(await secret("gitlab_oauth")).toBe("");
    await expect(setSecret("gitlab_oauth", "{}")).rejects.toThrow(/no permitida/);
  });
  it("no manda la renovación a otro servidor si cambias la dirección de GitLab", async () => {
    await start(soon());
    process.env.KERN_GITLAB_API = "http://127.0.0.1:1";
    expect(await gitlabToken()).toBe(T("a")); expect(calls.length).toBe(0);
    process.env.KERN_GITLAB_API = base;
  });
});
