import { test, expect } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { pathToFileURL } from "node:url";
import { recoverRestore, restoreTransaction } from "./restoreJournal.js";

test("AT-07: real abrupt process termination mid-restore and idempotent startup recovery", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "celyn-restore-"));
  const a = path.join(home, "settings.json"), b = path.join(home, "tasks.json");
  try {
    await fs.writeFile(a, '{"old":1}');
    const url = pathToFileURL(path.resolve("src/restoreJournal.ts")).href;
    const code = `import {restoreTransaction} from ${JSON.stringify(url)}; await restoreTransaction(process.env.TEST_HOME,new Map([["settings.json",Buffer.from('{"new":1}')],["tasks.json",Buffer.from('{"new":2}')]]),async n=>{if(n===1){console.log("READY");await new Promise(r=>setInterval(r,60000));}});`;
    const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", code], { env: { ...process.env, TEST_HOME: home }, stdio: ["ignore", "pipe", "pipe"] });
    const died = once(child, "exit");
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("restore child timeout")), 10000);
        child.stdout.on("data", chunk => { if (String(chunk).includes("READY")) { clearTimeout(timer); resolve(); } });
        child.once("exit", () => { clearTimeout(timer); reject(new Error("restore child exited early")); });
      });
      expect(await fs.readFile(a, "utf8")).toBe('{"new":1}');
    } finally { child.kill("SIGKILL"); await died; }
    expect(await recoverRestore(home)).toBe(true);
    expect(await recoverRestore(home)).toBe(false);
    expect(await fs.readFile(a, "utf8")).toBe('{"old":1}');
    await expect(fs.stat(b)).rejects.toMatchObject({ code: "ENOENT" });
    await restoreTransaction(home, new Map([["settings.json", Buffer.from('{"new":3}')], ["tasks.json", Buffer.from("{}")]]));
    expect(await recoverRestore(home)).toBe(false);
    expect(await fs.readFile(a, "utf8")).toBe('{"new":3}');
  } finally { await fs.rm(home, { recursive: true, force: true }); }
}, 20000);

test("AT-07: simulated disk-full after first write rolls back originals", async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "celyn-rollback-"));
  try {
    await fs.writeFile(path.join(home, "settings.json"), "old");
    await expect(restoreTransaction(home, new Map([["settings.json", Buffer.from("new")], ["tasks.json", Buffer.from("{}")]]), async () => { throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" }); })).rejects.toThrow("ENOSPC");
    expect(await fs.readFile(path.join(home, "settings.json"), "utf8")).toBe("old");
    expect(await recoverRestore(home)).toBe(false);
  } finally { await fs.rm(home, { recursive: true, force: true }); }
});
