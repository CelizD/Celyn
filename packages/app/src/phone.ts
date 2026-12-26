// «Conectar mi celular»: activa el puente, enseña el QR, aprueba celulares y les quita el acceso
import qrcode from "qrcode-generator";
import { askConfirm } from "./dialogs";

interface Status { enabled: boolean; relay: string; state: "off" | "connecting" | "online" | "error"; error: string; hostId: string; devices: { id: string; name: string; created: number; seen: number; online: boolean }[]; pending: { id: string; name: string; code: string }[] }
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = "", css = "") => { const e = document.createElement(tag); e.textContent = text; e.style.cssText = css; return e; };
const DIM = "color:var(--dim);margin:0";

async function call(body?: object): Promise<any> {
  const r = await fetch("/api/remote", body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? "Error " + r.status);
  return j;
}

let refresh: (() => void) | null = null;
/** Un celular pide entrar: abre el diálogo o lo actualiza */
export const phoneRequest = () => { if (refresh) refresh(); else void showPhone(); };

export async function showPhone() {
  if (refresh) return refresh();
  const back = el("div", "", "position:fixed;inset:0;background:var(--overlay);z-index:200000;display:grid;place-items:center");
  const box = el("div", "", "background:var(--panel);border:1px solid var(--border);border-radius:18px;padding:22px;width:min(440px,94vw);max-height:92vh;overflow:auto;box-shadow:var(--shadow-lg);display:grid;gap:12px");
  box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true"); box.setAttribute("aria-label", "Conectar mi celular"); box.tabIndex = -1;
  back.append(box);
  let qr: { url: string; expires: number } | null = null, error = "", last = "", closed = false, before = document.activeElement as HTMLElement | null;
  const close = () => { closed = true; clearInterval(timer); refresh = null; back.remove(); removeEventListener("keydown", key, true); before?.focus?.(); };
  const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  const btn = (text: string, run: () => Promise<unknown> | void, main = false) => {
    const b = el("button", text, main ? "background:var(--accent);color:var(--panel);border-color:var(--accent)" : "");
    b.onclick = async () => { b.disabled = true; error = ""; try { await run(); } catch (e) { error = (e as Error).message; } last = ""; await tick(); };
    return b;
  };
  const row = (...n: Node[]) => { const d = el("div", "", "display:flex;gap:8px;align-items:center;flex-wrap:wrap"); d.append(...n); return d; };
  const draw = (s: Status) => {
    const out: Node[] = [el("h3", "Conectar mi celular", "margin:0;font-family:var(--serif)")];
    if (error || (s.enabled && s.state === "error")) { const p = el("p", error || s.error, "margin:0;color:var(--danger)"); p.setAttribute("role", "alert"); out.push(p); }
    if (s.pending.length) qr = null; // ese código ya está usado
    for (const p of s.pending) {
      const d = el("div", "", "border:2px solid var(--accent);border-radius:12px;padding:12px;display:grid;gap:8px");
      d.append(el("b", `«${p.name}» quiere controlar esta computadora`), el("div", p.code, "font:700 32px ui-monospace,monospace;text-align:center"),
        el("p", "Permítelo solo si ves este mismo número en tu celular. Podrá usar todas tus terminales.", DIM),
        row(btn("Permitir", () => call({ action: "approve", id: p.id }).then(() => { qr = null; }), true), btn("Rechazar", () => call({ action: "reject", id: p.id }))));
      out.push(d);
    }
    if (!s.enabled) {
      out.push(el("p", "Usa las terminales y los agentes de esta computadora desde el celular, estés donde estés. En el celular solo hace falta el navegador.", DIM),
        el("p", "Quien tenga un celular aprobado podrá ejecutar cualquier cosa aquí. Puedes quitarle el acceso cuando quieras.", DIM));
      const i = el("input", "", "width:100%"); i.placeholder = "https://puente.ejemplo.com"; i.value = s.relay; i.setAttribute("aria-label", "Dirección del puente");
      const l = el("label", "Servidor puente", "display:grid;gap:4px"); l.append(i);
      out.push(l, btn("Activar", () => call({ action: "enable", relay: i.value }), true));
    } else {
      if (s.state === "connecting") out.push(el("p", "Conectando con el puente…", DIM));
      if (qr && qr.expires < Date.now()) qr = null;
      if (qr) {
        const q = qrcode(0, "L"); q.addData(qr.url); q.make();
        const img = el("img", "", "width:260px;max-width:100%;justify-self:center;background:#fff;padding:10px;border-radius:12px;image-rendering:pixelated"); img.src = q.createDataURL(6, 0); img.alt = "Código QR para el celular"; img.dataset.url = qr.url;
        out.push(img, el("p", "Escanéalo con la cámara del celular. Vale para un solo celular durante 5 minutos: no lo compartas.", DIM));
      } else if (s.state === "online") out.push(btn(s.devices.length ? "Añadir otro celular" : "Mostrar código QR", async () => { qr = await call({ action: "pair" }); }, true));
      if (s.devices.length) out.push(el("b", "Celulares con acceso"));
      for (const d of s.devices) {
        const name = el("span", d.name + (d.online ? " · conectado ahora" : ` · última vez ${new Date(d.seen).toLocaleString()}`), "flex:1;min-width:0");
        out.push(row(name, btn("Quitar acceso", async () => { if (await askConfirm(`¿Quitar el acceso a «${d.name}»?`)) await call({ action: "revoke", id: d.id }); })));
      }
      out.push(el("p", `Puente: ${s.relay}`, DIM + ";font-size:12.5px;word-break:break-all"));
      if (s.state === "error") out.push(el("p", `Código de esta computadora: ${s.hostId}`, DIM + ";font-size:12.5px;word-break:break-all;user-select:text"));
      out.push(btn("Desactivar", () => call({ action: "disable" }).then(() => { qr = null; })));
    }
    const c = el("button", "Cerrar"); c.onclick = close; out.push(c);
    const focus = [...box.querySelectorAll("button,input")].indexOf(document.activeElement as Element);
    box.replaceChildren(...out);
    if (focus >= 0) (box.querySelectorAll<HTMLElement>("button,input")[focus] ?? box).focus();
  };
  const tick = async () => {
    let s: Status; try { s = await call(); } catch (e) { error = (e as Error).message; return; }
    const now = JSON.stringify([s, qr && qr.expires > Date.now(), error]);
    if (!closed && now !== last) { last = now; draw(s); } // solo si cambió algo: no borra lo que estés escribiendo
  };
  refresh = () => void tick();
  const timer = setInterval(() => void tick(), 1500);
  addEventListener("keydown", key, true);
  document.body.append(back);
  await tick(); box.focus();
}
