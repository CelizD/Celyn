// Lo que recuerda este celular: su clave (no se puede exportar) y las computadoras emparejadas
import { newPair, type Pair } from "../../../daemon/src/remotecrypto";
export interface Host { id: string; key: string; name: string; seen: number }

const open = () => new Promise<IDBDatabase>((res, rej) => {
  const r = indexedDB.open("celyn-remote", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("kv");
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
async function kv<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  try { return await new Promise<T>((res, rej) => { const tx = db.transaction("kv", mode), r = f(tx.objectStore("kv")); tx.oncomplete = () => res(r.result as T); tx.onerror = tx.onabort = () => rej(tx.error); }); }
  finally { db.close(); }
}
export async function me(): Promise<Pair> {
  const had = await kv<Pair | undefined>("readonly", (s) => s.get("me"));
  if (had) return had;
  const p = await newPair();
  await kv("readwrite", (s) => s.put(p, "me"));
  void navigator.storage?.persist?.(); // que el navegador no la borre por falta de uso
  return p;
}
export const hosts = async () => (await kv<Host[] | undefined>("readonly", (s) => s.get("hosts"))) ?? [];
export async function remember(h: Host) { const l = (await hosts()).filter((x) => x.id !== h.id); await kv("readwrite", (s) => s.put([h, ...l], "hosts")); }
export async function forget(id: string) { const l = (await hosts()).filter((x) => x.id !== id); await kv("readwrite", (s) => s.put(l, "hosts")); }
