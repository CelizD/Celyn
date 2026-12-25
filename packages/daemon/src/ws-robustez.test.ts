// Arranca el daemon de verdad y comprueba que un cliente hostil no lo tumba
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import WebSocket from "ws";

const PORT = 7000 + Math.floor(Math.random() * 800) + 100;
const BASE = `127.0.0.1:${PORT}`;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "kern-ws-"));
const here = path.dirname(fileURLToPath(import.meta.url));
const tsx = path.join(path.dirname(createRequire(import.meta.url).resolve("tsx/package.json")), "dist/cli.mjs");
const TOKEN = crypto.randomBytes(24).toString("base64url"); // compartir exige que el propietario tenga clave
const AUTH = { authorization: "Bearer " + TOKEN };
let daemon: ChildProcess;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = () => fetch(`http://${BASE}/api/info`, { headers: AUTH }).then((r) => r.ok, () => false);
const post = (p: string, body: unknown) => fetch(`http://${BASE}${p}`, { method: "POST", headers: { "content-type": "application/json", ...AUTH }, body: JSON.stringify(body) }).then((r) => r.json() as Promise<any>);
const open = (q = "") => new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://${BASE}/ws${q}`, q ? {} : { headers: AUTH }); w.once("open", () => res(w)); w.once("error", rej); });

beforeAll(async () => {
  daemon = spawn(process.execPath, [tsx, path.join(here, "index.ts")], { env: { ...process.env, KERN_HOME: home, KERN_PORT: String(PORT), KERN_HOST: "127.0.0.1", KERN_TOKEN: TOKEN, KERN_NO_BACKUP: "1", KERN_NO_KEYCHAIN: "1" }, stdio: "ignore" });
  for (let i = 0; i < 100 && !(await alive()); i++) await sleep(100);
}, 20_000);
afterAll(() => { daemon.kill(); });

describe("robustez del WebSocket", () => {
  it("ignora mensajes mal formados", async () => {
    const w = await open();
    for (const m of ["null", "42", "no-es-json", JSON.stringify({ type: "input", id: "x", data: null })]) w.send(m);
    await sleep(500);
    expect(await alive()).toBe(true);
    w.close();
  });

  it("revocar corta al visor, y una trama inválida suya no tumba el daemon", async () => {
    const owner = await open();
    owner.send(JSON.stringify({ type: "create", id: "t1", cols: 80, rows: 24 }));
    await sleep(800);
    const link = async () => (await post("/api/share", { id: "t1", minutes: 5 })).path.split("/").pop() as string;

    const viewer = await open("?share=" + (await link()));
    const closed = new Promise<boolean>((res) => viewer.once("close", () => res(true)));
    await post("/api/share/revoke", {});
    expect(await Promise.race([closed, sleep(2000).then(() => false)])).toBe(true);

    const sock = net.connect(PORT, "127.0.0.1");
    sock.write(`GET /ws?share=${await link()} HTTP/1.1\r\nHost: ${BASE}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${crypto.randomBytes(16).toString("base64")}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
    await sleep(300);
    sock.write(Buffer.from([0x81, 0x01, 0x41])); // trama de cliente sin máscara
    await sleep(500);
    expect(await alive()).toBe(true);
    sock.destroy();
    owner.send(JSON.stringify({ type: "kill", id: "t1" }));
    owner.close();
  }, 15_000);
});
