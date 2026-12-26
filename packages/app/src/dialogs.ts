import { esc } from "./html.js";
// prompt(), confirm() y alert() no existen en la app de escritorio (Electron): prompt() lanza un error y confirm()
// devuelve siempre false, así que botones como «Lanzar agente» no hacían nada. Aquí hay versiones propias que
// se usan en el escritorio; en un navegador normal se siguen usando las nativas.
const custom = () => !!(window as any).kernDesktop;

function modal(message: string, opts: { input?: "line" | "area"; def?: string; ok?: string; cancel?: boolean }): Promise<string | null> {
  return new Promise((resolve) => {
    const prev = document.activeElement as HTMLElement | null;
    const wrap = document.createElement("div");
    wrap.className = "kdlg-wrap";
    wrap.innerHTML = `<div class="kdlg" role="dialog" aria-modal="true" aria-labelledby="kdlg-msg"><div id="kdlg-msg" class="kdlg-msg"></div>
      ${opts.input === "area" ? '<textarea class="kdlg-in" rows="6" aria-label="Respuesta"></textarea>' : opts.input ? '<input class="kdlg-in" aria-label="Respuesta">' : ""}
      <div class="kdlg-btns">${opts.cancel === false ? "" : '<button type="button" class="kdlg-no">Cancelar</button>'}<button type="button" class="kdlg-ok">${esc(opts.ok ?? "Aceptar")}</button></div></div>`;
    wrap.querySelector(".kdlg-msg")!.textContent = message;
    const inp = wrap.querySelector<HTMLInputElement | HTMLTextAreaElement>(".kdlg-in");
    if (inp) inp.value = opts.def ?? "";
    const done = (v: string | null) => { wrap.remove(); window.removeEventListener("keydown", key, true); prev?.focus?.(); resolve(v); };
    const accept = () => done(inp ? inp.value : "");
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(opts.cancel === false ? "" : null); }
      else if (e.key === "Enter" && (opts.input !== "area" || e.ctrlKey) && (e.target as HTMLElement)?.tagName !== "BUTTON") { e.preventDefault(); e.stopPropagation(); accept(); }
      else if (e.key === "Tab") { const f = [...wrap.querySelectorAll<HTMLElement>("input,textarea,button")]; const i = f.indexOf(document.activeElement as HTMLElement); e.preventDefault(); f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus(); }
    };
    window.addEventListener("keydown", key, true);
    wrap.querySelector(".kdlg-ok")!.addEventListener("click", accept);
    wrap.querySelector(".kdlg-no")?.addEventListener("click", () => done(null));
    wrap.addEventListener("mousedown", (e) => { if (e.target === wrap && opts.cancel !== false) done(null); });
    document.body.append(wrap);
    (inp ?? wrap.querySelector<HTMLElement>(".kdlg-ok")!).focus();
    inp?.select();
  });
}

/** Las macros graban y repiten las respuestas también con los diálogos propios. answer() devuelve undefined si no hay nada que repetir */
export const dialogHooks: { answer?: () => string | null | undefined; record?: (r: string | null) => void } = {};

/** Pregunta un texto: devuelve null si se cancela (igual que prompt) */
export async function askText(message: string, def = ""): Promise<string | null> {
  if (!custom()) return prompt(message, def);
  const auto = dialogHooks.answer?.();
  if (auto !== undefined) return auto;
  const r = await modal(message, { input: def.includes("\n") ? "area" : "line", def });
  dialogHooks.record?.(r);
  return r;
}
/** Pide confirmación (igual que confirm) */
export async function askConfirm(message: string): Promise<boolean> {
  if (!custom()) return confirm(message);
  return (await modal(message, {})) !== null;
}
/** Muestra un aviso (igual que alert) */
export async function tell(message: string): Promise<void> {
  if (!custom()) { alert(message); return; }
  await modal(message, { cancel: false });
}
