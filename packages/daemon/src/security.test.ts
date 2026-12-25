import { describe, it, expect, beforeEach } from "vitest";
import type http from "node:http";
import { sameOrigin, hostAllowed, blocked, recordFail, resetFails, AUTH_LIMIT, assertSafeBind, createSession, sessionValid, clearSessions, SESSION_TTL_MS, SESSION_IDLE_MS, touchSession, createInvite, consumeInvite, INVITE_TTL_MS } from "./security.js";

const req = (headers: Record<string, string>) => ({ headers }) as unknown as http.IncomingMessage;

describe("seguridad web", () => {
  beforeEach(() => { resetFails(); clearSessions(); });

  it("rechaza exposición de red sin token fuerte antes de escuchar", () => {
    for (const host of ["0.0.0.0", "::", "192.168.1.2"]) {
      expect(() => assertSafeBind(host, "")).toThrow();
      expect(() => assertSafeBind(host, "corto")).toThrow();
      expect(() => assertSafeBind(host, "1234567890123456")).toThrow();
      expect(() => assertSafeBind(host, "1234567890123456", "cert", "key", "celyn.test")).not.toThrow();
    }
    expect(() => assertSafeBind("127.0.0.1", "")).not.toThrow();
    expect(() => assertSafeBind("::1", "")).not.toThrow();
  });

  it("emite sesiones independientes, expira y revoca al reiniciar", () => {
    const first = createSession(1000), second = createSession(1000);
    expect(first).not.toBe(second);
    for (let t = 1000; t < 1000 + SESSION_TTL_MS; t += SESSION_IDLE_MS / 2) expect(touchSession(first, t)).toBe(true);
    expect(sessionValid(first, 1000 + SESSION_TTL_MS - 1)).toBe(true);
    expect(sessionValid(first, 1000 + SESSION_TTL_MS)).toBe(false);
    expect(sessionValid("inventado", 1001)).toBe(false);
    clearSessions();
    expect(sessionValid(second, 1001)).toBe(false);
  });

  it("vence por inactividad y no recupera una sesión caducada", () => {
    const id = createSession(1000);
    expect(touchSession(id, 1000 + SESSION_IDLE_MS - 1)).toBe(true);
    expect(sessionValid(id, 1000 + SESSION_IDLE_MS)).toBe(true);
    expect(touchSession(id, 1000 + 2 * SESSION_IDLE_MS)).toBe(false);
  });
  it("las invitaciones son opacas, de un solo uso y caducan", () => {
    const id = createInvite(1000), second = createInvite(1000);
    expect(id).not.toBe(second);
    expect(consumeInvite(id, 1001)).toBe(true);
    expect(consumeInvite(id, 1002)).toBe(false);
    expect(consumeInvite(second, 1000 + INVITE_TTL_MS)).toBe(false);
  });
  it("acepta peticiones sin Origin y del mismo sitio; rechaza otros orígenes", () => {
    expect(sameOrigin(req({ host: "localhost:7777" }))).toBe(true);
    expect(sameOrigin(req({ host: "localhost:7777", origin: "http://localhost:7777" }))).toBe(true);
    expect(sameOrigin(req({ host: "localhost:7777", origin: "https://evil.example" }))).toBe(false);
    expect(sameOrigin(req({ host: "localhost:7777", origin: "https://localhost:7777" }))).toBe(false);
    expect(sameOrigin(req({ host: "localhost:7777", origin: "http://localhost:7777/path" }))).toBe(false);
    expect(sameOrigin({ ...req({ host: "localhost:7777", cookie: "kern=x" }), method: "POST" } as http.IncomingMessage)).toBe(false);
    expect(sameOrigin(req({ host: "localhost:7777", origin: "http://localhost:8888" }))).toBe(false);
    expect(sameOrigin(req({ host: "localhost:7777", origin: "null" }))).toBe(false);
  });

  it("sin token y en local solo atiende a localhost (DNS rebinding)", () => {
    expect(hostAllowed(req({ host: "localhost:7777" }))).toBe(true);
    expect(hostAllowed(req({ host: "127.0.0.1:7777" }))).toBe(true);
    expect(hostAllowed(req({ host: "[::1]:7777" }))).toBe(true);
    expect(hostAllowed(req({ host: "rebind.evil.example:7777" }))).toBe(false);
    expect(hostAllowed(req({}))).toBe(false);
  });

  it("bloquea una IP tras demasiados fallos y la libera pasado el castigo; el localhost nunca se bloquea", () => {
    const t0 = 1_000_000;
    for (let i = 0; i < AUTH_LIMIT.max - 1; i++) recordFail("203.0.113.9", t0 + i);
    expect(blocked("203.0.113.9", t0 + 100)).toBe(false);
    recordFail("203.0.113.9", t0 + 200);
    expect(blocked("203.0.113.9", t0 + 300)).toBe(true);
    expect(blocked("203.0.113.9", t0 + AUTH_LIMIT.lockMs + 1000)).toBe(false);
    expect(blocked("198.51.100.1", t0)).toBe(false);
    for (let i = 0; i < 50; i++) recordFail("127.0.0.1", t0);
    for (let i = 0; i < 50; i++) recordFail("::ffff:127.0.0.1", t0);
    expect(blocked("127.0.0.1", t0)).toBe(false);
    expect(blocked("::ffff:127.0.0.1", t0)).toBe(false);
  });

  it("los fallos antiguos no se acumulan", () => {
    const t0 = 5_000_000;
    for (let i = 0; i < AUTH_LIMIT.max - 1; i++) recordFail("203.0.113.7", t0);
    recordFail("203.0.113.7", t0 + AUTH_LIMIT.windowMs + 10);
    expect(blocked("203.0.113.7", t0 + AUTH_LIMIT.windowMs + 20)).toBe(false);
  });
});
