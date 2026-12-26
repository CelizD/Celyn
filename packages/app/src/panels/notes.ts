import type { PanelContent } from "../panel";
import { renderMarkdown, toggleTask } from "../markdown";
import { icon, withIcon, dot } from "../icons";

type Fmt = { label: string; title: string; run: (ta: HTMLTextAreaElement) => void };

/** Envuelve la selección (o inserta el marcador) y deja el cursor dentro */
function wrap(ta: HTMLTextAreaElement, a: string, b = a, ph = "texto") {
  const { selectionStart: s, selectionEnd: e, value } = ta;
  const sel = value.slice(s, e) || ph;
  ta.setRangeText(a + sel + b, s, e, "end");
  ta.setSelectionRange(s + a.length, s + a.length + sel.length);
}
/** Antepone un prefijo a cada línea seleccionada */
function prefix(ta: HTMLTextAreaElement, p: (i: number) => string) {
  const { value } = ta;
  const s = value.lastIndexOf("\n", ta.selectionStart - 1) + 1;
  let e = value.indexOf("\n", ta.selectionEnd); if (e < 0) e = value.length;
  const block = value.slice(s, e).split("\n").map((l, i) => p(i) + l).join("\n");
  ta.setRangeText(block, s, e, "select");
}
const FORMATS: Fmt[] = [
  { label: "B", title: "Negrita", run: (t) => wrap(t, "**") },
  { label: "I", title: "Cursiva", run: (t) => wrap(t, "*") },
  { label: "H", title: "Título", run: (t) => prefix(t, () => "## ") },
  { label: "Lista", title: "Lista con viñetas", run: (t) => prefix(t, () => "- ") },
  { label: "1.", title: "Lista numerada", run: (t) => prefix(t, (i) => `${i + 1}. `) },
  { label: "[ ]", title: "Tarea", run: (t) => prefix(t, () => "- [ ] ") },
  { label: "</>", title: "Código", run: (t) => (t.value.slice(t.selectionStart, t.selectionEnd).includes("\n") ? wrap(t, "```\n", "\n```", "código") : wrap(t, "`", "`", "código")) },
  { label: "Enlace", title: "Insertar enlace", run: (t) => wrap(t, "[", "](https://)", "texto") },
];

export function createNotes(props: Record<string, any>, onChange: () => void): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%";
  el.innerHTML = `
    <div class="notes-bar" style="display:flex;flex-wrap:wrap;gap:4px;padding:4px 8px;border-bottom:1px solid var(--border);align-items:center"></div>
    <textarea class="notes-area" placeholder="Notas (admite Markdown)…" style="flex:1"></textarea>
    <div class="md-view" style="flex:1;overflow:auto;padding:10px 18px;display:none"></div>`;
  const bar = el.querySelector<HTMLElement>(".notes-bar")!;
  const ta = el.querySelector<HTMLTextAreaElement>(".notes-area")!;
  const view = el.querySelector<HTMLElement>(".md-view")!;
  ta.value = props.text ?? "";
  let preview = props.mode === "preview";

  const fire = () => { props.text = ta.value; onChange(); };
  for (const f of FORMATS) {
    const b = document.createElement("button");
    b.textContent = f.label; b.title = f.title; b.className = "fmt";
    b.style.cssText = "padding:1px 9px;font-weight:600";
    b.onmousedown = (e) => e.preventDefault(); // no quitar el foco al área
    b.onclick = () => { if (preview) return; f.run(ta); ta.focus(); fire(); };
    bar.append(b);
  }
  const spacer = Object.assign(document.createElement("span"), { style: "flex:1" });
  const toggle = document.createElement("button");
  toggle.className = "md-toggle";
  bar.append(spacer, toggle);

  const apply = () => {
    ta.style.display = preview ? "none" : "";
    view.style.display = preview ? "block" : "none";
    bar.querySelectorAll<HTMLButtonElement>(".fmt").forEach((b) => (b.style.opacity = preview ? ".35" : "1"));
    toggle.innerHTML = preview ? withIcon("edit", "Editar", 14) : withIcon("eye", "Vista previa", 14);
    if (preview) view.innerHTML = renderMarkdown(ta.value) || `<span style="color:var(--dim)">Nada que mostrar todavía</span>`;
    props.mode = preview ? "preview" : "edit";
  };
  toggle.onclick = () => { preview = !preview; apply(); onChange(); if (!preview) ta.focus(); };
  view.addEventListener("change", (e) => {
    const cb = e.target as HTMLInputElement;
    if (cb.dataset.line === undefined) return;
    ta.value = toggleTask(ta.value, +cb.dataset.line);
    fire(); apply();
  });
  ta.addEventListener("input", fire);
  ta.addEventListener("keydown", (e) => {
    // atajos de formato dentro de la nota (Ctrl+B queda para la barra lateral)
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "i") { e.preventDefault(); FORMATS[1].run(ta); fire(); }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "p") { e.preventDefault(); toggle.click(); }
  });
  apply();
  return {
    el, focus: () => (preview ? view : ta).focus(), searchText: () => ta.value,
    insertText(t: string) { if (preview) { preview = false; apply(); } ta.focus(); ta.setRangeText(t, ta.selectionStart, ta.selectionEnd, "end"); ta.dispatchEvent(new Event("input")); },
    update(p) { if (document.activeElement !== ta && p.text !== ta.value) { ta.value = p.text ?? ""; props.text = ta.value; if (preview) apply(); } },
  };
}
