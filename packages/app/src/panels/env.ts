import type { PanelContent } from "../panel";
import { icon, withIcon, dot } from "../icons";
const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const field = "background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:8px;padding:3px 8px;font:12px ui-monospace,monospace";

/** `raw`: la línea tal como estaba; se conserva mientras no se edite el valor (comentarios al final, comillas, export…) */
type Line = { kind: "kv"; key: string; value: string; raw?: string; exp?: string } | { kind: "raw"; text: string };

// mismas reglas que parseDotenv en el daemon, para que se vea lo que de verdad recibirá la terminal
export function parseEnv(text: string): Line[] {
  if (!text.trim()) return [];
  return text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n").map((l) => {
    const m = l.match(/^\s*(export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*(.*)$/);
    if (!m) return { kind: "raw", text: l } as Line;
    let v = m[3].trim();
    const q = /^(["'])(.*)\1\s*(?:#.*)?$/.exec(v);
    if (q) v = q[1] === '"' ? q[2].replace(/\\n/g, "\n").replace(/\\"/g, '"') : q[2];
    else v = v.replace(/\s+#.*$/, "");
    // un valor con espacios y sin comillas no lo entienden otras herramientas: ese sí se entrecomilla al guardar
    return { kind: "kv", key: m[2], value: v, exp: m[1], ...(!q && /\s/.test(m[3].trim()) && !m[3].includes("#") ? {} : { raw: l }) } as Line;
  });
}
const quote = (v: string) =>
  v !== "" && !/[\s#"'$\\]/.test(v) ? v : /["\\$]/.test(v) && !/['\n]/.test(v) ? `'${v}'` : `"${v.replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
export function serializeEnv(lines: Line[]): string {
  return lines.map((l) => l.kind === "raw" ? l.text : l.raw ?? `${l.exp ?? ""}${l.key}=${quote(l.value)}`).join("\n") + "\n";
}

/** Edita el archivo .env de un proyecto: valores ocultos por defecto, conserva comentarios, avisa si no está en .gitignore */
export function createEnv(props: Record<string, any>, onChange: () => void, toast: (m: string) => void): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;font:13px var(--sans)";
  el.innerHTML = `
    <div style="display:flex;gap:6px;padding:6px;border-bottom:1px solid var(--border)">
      <input class="dir" style="flex:1;${field}" placeholder="carpeta del proyecto"><input class="fname" aria-label="Nombre del archivo" style="width:110px;${field}" value=".env"><button class="load">Abrir</button><button class="save">${withIcon("save", "Guardar", 15)}</button>
    </div>
    <div class="warn" style="padding:4px 10px;color:var(--warn);display:none"></div>
    <div class="rows" style="flex:1;overflow:auto;padding:4px 0"></div>
    <div style="display:flex;gap:6px;padding:6px;border-top:1px solid var(--border)"><input class="nk" style="width:38%;${field}" placeholder="NUEVA_VARIABLE"><input class="nv" style="flex:1;${field}" placeholder="valor"><button class="add">Añadir</button></div>`;
  const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
  const dir = q<HTMLInputElement>(".dir"), fname = q<HTMLInputElement>(".fname"), rows = q(".rows"), warn = q(".warn");
  dir.value = props.dir ?? "~"; fname.value = props.file ?? ".env";
  let lines: Line[] = [], dirty = false, loaded = "", crlf = false;
  const reveal = new Set<number>();
  const path = () => `${dir.value.replace(/[\\/]+$/, "")}/${fname.value}`;

  const draw = () => {
    rows.replaceChildren();
    lines.forEach((l, i) => {
      if (l.kind === "raw") { if (l.text.trim()) rows.append(Object.assign(document.createElement("div"), { textContent: l.text, style: "padding:1px 12px;color:var(--dim);font:12px ui-monospace,monospace" })); return; }
      const r = document.createElement("div");
      r.className = "env-row"; r.dataset.key = l.key;
      r.style.cssText = "display:flex;gap:6px;padding:2px 8px;align-items:center";
      r.innerHTML = `<span style="width:38%;overflow:hidden;text-overflow:ellipsis;font:12px ui-monospace,monospace"><b>${esc(l.key)}</b></span><input class="v" type="${reveal.has(i) ? "text" : "password"}" value="${esc(l.value)}" style="flex:1;${field}"><button class="eye" title="Mostrar/ocultar">${icon(reveal.has(i) ? "eyeOff" : "eye", 15)}</button><button class="del" title="Quitar">×</button>`;
      r.querySelector<HTMLInputElement>(".v")!.oninput = (e) => { l.value = (e.target as HTMLInputElement).value; delete l.raw; dirty = true; };
      r.querySelector<HTMLInputElement>(".v")!.onkeydown = (e) => e.stopPropagation();
      r.querySelector<HTMLElement>(".eye")!.onclick = () => { reveal.has(i) ? reveal.delete(i) : reveal.add(i); draw(); };
      r.querySelector<HTMLElement>(".del")!.onclick = () => { lines.splice(i, 1); reveal.clear(); dirty = true; draw(); };
      rows.append(r);
    });
    if (!rows.children.length) rows.innerHTML = `<div style="padding:10px;color:var(--dim)">Sin variables. Añade la primera abajo.</div>`;
  };
  const checkIgnore = async () => {
    warn.style.display = "none";
    try {
      const r = await fetch(`/api/file?path=${encodeURIComponent(dir.value.replace(/[\\/]+$/, "") + "/.gitignore")}`);
      const ign = r.ok ? ((await r.json()).content as string) : "";
      const covered = ign.split("\n").some((l) => { const t = l.trim(); return t === fname.value || t === "/" + fname.value || t === ".env*" || t === "*.env"; });
      if (!covered && /^\.env/.test(fname.value)) { warn.style.display = "block"; warn.textContent = `Aviso: ${fname.value} no está en .gitignore: podrías subir tus secretos a git sin querer.`; }
    } catch {}
  };
  const load = async () => {
    props.dir = dir.value; props.file = fname.value; onChange();
    let r: Response | null = await fetch(`/api/file?path=${encodeURIComponent(path())}`).catch(() => null);
    loaded = "";
    if (r && !r.ok && r.status !== 404) r = null;
    const text: string = r?.ok ? (await r.json()).content : "";
    crlf = text.includes("\r\n");
    lines = parseEnv(text);
    if (!r) { reveal.clear(); dirty = false; draw(); toast(`No se pudo leer ${fname.value}: no se guardará encima`); return; }
    loaded = path();
    reveal.clear(); dirty = false; draw(); checkIgnore();
    if (!r.ok) toast(`${fname.value} no existe todavía: se creará al guardar`);
  };
  q(".load").onclick = load;
  q(".save").onclick = async () => {
    if (loaded !== path()) { toast("Pulsa «Abrir» antes de guardar: lo que se ve no es de ese archivo"); return; }
    const text = serializeEnv(lines);
    const r = await fetch(`/api/file?path=${encodeURIComponent(path())}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: crlf ? text.replace(/\n/g, "\r\n") : text }) }).catch(() => ({ ok: false }));
    if (r.ok) dirty = false;
    toast(r.ok ? `${fname.value} guardado` : "No se pudo guardar"); checkIgnore();
  };
  const add = () => {
    const k = q<HTMLInputElement>(".nk").value.trim(), v = q<HTMLInputElement>(".nv").value;
    if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(k)) { toast("Nombre de variable no válido"); return; }
    const ex = lines.find((l): l is Extract<Line, { kind: "kv" }> => l.kind === "kv" && l.key === k);
    if (ex) { ex.value = v; delete ex.raw; } else lines.push({ kind: "kv", key: k, value: v });
    q<HTMLInputElement>(".nk").value = ""; q<HTMLInputElement>(".nv").value = ""; dirty = true; draw();
  };
  q(".add").onclick = add;
  for (const sel of [".dir", ".fname", ".nk", ".nv"]) q<HTMLInputElement>(sel).onkeydown = (e) => { if (e.key === "Enter") (sel === ".nk" || sel === ".nv" ? add : load)(); e.stopPropagation(); };
  load();
  return { el, focus: () => dir.focus(), searchText: () => lines.filter((l) => l.kind === "kv").map((l) => (l as any).key).join(" ") };
}
