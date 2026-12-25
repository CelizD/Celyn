import type { PanelContent } from "../panel";
import { say } from "../say";
const field = "background:var(--code-bg);color:inherit;border:1px solid var(--border);border-radius:8px;padding:3px 8px";
const fmt = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const hours = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : `${Math.round(s / 60)} min`);
const DAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

/** Pomodoro con registro de tiempo: el trabajo se suma al proyecto y Voran avisa de los descansos */
export function createPomodoro(props: Record<string, any>, onChange: () => void): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;height:100%;font:13px var(--sans);padding:8px;gap:8px";
  el.innerHTML = `
    <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
      <input class="dir" aria-label="Carpeta del proyecto" style="flex:1;min-width:130px;${field}" placeholder="carpeta del proyecto">
      <label>Trabajo <input class="work" style="width:46px;${field}" aria-label="Minutos de trabajo"> min</label>
      <label>Descanso <input class="brk" style="width:46px;${field}" aria-label="Minutos de descanso"> min</label>
    </div>
    <div style="text-align:center"><div class="phase" style="color:var(--dim)"></div><div class="clock" role="timer" style="font:600 44px var(--serif, Georgia, serif)"></div>
      <button class="go"></button> <button class="reset">Reiniciar</button></div>
    <div class="rep" style="flex:1;overflow:auto"></div>`;
  const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
  const dir = q<HTMLInputElement>(".dir"), work = q<HTMLInputElement>(".work"), brk = q<HTMLInputElement>(".brk");
  dir.value = props.dir ?? "~"; work.value = String(props.work ?? 25); brk.value = String(props.brk ?? 5);
  let phase: "work" | "break" = props.phase ?? "work", endsAt: number = props.endsAt ?? 0, running = !!props.running, left = 0, credited = Date.now(), pending = 0, owner = dir.value; // owner: carpeta a la que pertenece el tiempo pendiente
  const mins = (i: HTMLInputElement, d: number) => Math.min(180, Math.max(0.05, parseFloat(i.value.replace(",", ".")) || d));
  const total = () => (phase === "work" ? mins(work, 25) : mins(brk, 5)) * 60;
  const save = () => { props.dir = dir.value; props.work = work.value; props.brk = brk.value; props.phase = phase; props.endsAt = endsAt; props.running = running; onChange(); };

  const flush = async () => {
    const s = Math.round(pending); if (s < 1) return; pending -= s;
    const to = owner;
    try {
      const r = await fetch("/api/time", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dir: to, secs: s }) });
      if (!r.ok) throw 0;
      const j = await r.json(); if (to === owner) draw(j);
    } catch { if (to === owner) pending += s; }
  };
  const loadReport = async () => { try { draw(await (await fetch("/api/time?dir=" + encodeURIComponent(dir.value))).json()); } catch {} };
  function draw(r?: { days: { day: string; secs: number }[]; total: number }) {
    if (!r?.days) return;
    const max = Math.max(1, ...r.days.map((d) => d.secs));
    q(".rep").innerHTML = `<div style="color:var(--dim);margin-bottom:4px">Esta semana: <b style="color:var(--text)">${hours(r.total)}</b></div>` + r.days.map((d) => {
      const dt = new Date(d.day + "T12:00:00");
      return `<div style="display:flex;gap:8px;align-items:center;margin:2px 0"><span style="width:52px;color:var(--dim)">${DAYS[dt.getDay()]} ${dt.getDate()}</span><span style="flex:1;background:var(--code-bg);border-radius:6px;height:10px"><span style="display:block;height:10px;border-radius:6px;background:var(--accent);width:${Math.round((d.secs / max) * 100)}%"></span></span><span style="width:70px;text-align:right" data-day="${d.day}">${d.secs ? hours(d.secs) : "—"}</span></div>`;
    }).join("");
  }
  const show = () => {
    left = running ? Math.max(0, Math.round((endsAt - Date.now()) / 1000)) : left || total();
    q(".clock").textContent = fmt(left);
    q(".phase").textContent = phase === "work" ? (running ? "Trabajando" : "Listo para trabajar") : (running ? "Descanso" : "Descanso en pausa");
    q(".go").textContent = running ? "Pausar" : "Empezar";
  };
  const tick = () => {
    const now = Date.now();
    if (running && phase === "work") { pending += (now - credited) / 1000; }
    credited = now;
    if (running && now >= endsAt) {
      if (phase === "work") { void flush(); phase = "break"; say(`Terminaste ${work.value} minutos de trabajo. Descansa ${brk.value} minutos.`, "ok"); }
      else { phase = "work"; say("Se acabó el descanso. A trabajar.", "info"); }
      left = total(); endsAt = now + left * 1000; save();
    }
    if (pending >= 30) void flush();
    show();
  };
  q(".go").addEventListener("click", () => {
    if (running) { running = false; left = Math.max(0, Math.round((endsAt - Date.now()) / 1000)); void flush(); }
    else { running = true; credited = Date.now(); endsAt = Date.now() + (left || total()) * 1000; }
    save(); show();
  });
  q(".reset").addEventListener("click", () => { running = false; phase = "work"; left = 0; void flush(); save(); show(); });
  for (const i of [work, brk]) i.addEventListener("change", () => { if (!running) left = 0; save(); show(); });
  dir.addEventListener("change", () => { void flush(); owner = dir.value; pending = 0; save(); void loadReport(); });
  const timer = setInterval(tick, 500);
  show(); void loadReport();
  return {
    el, searchText: () => q(".phase").textContent + " " + fmt(left),
    dispose() { clearInterval(timer); void flush(); },
  };
}
