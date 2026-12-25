export type PanelType = string;
export type KnownPanelType = "terminal" | "notes" | "editor" | "git" | "zone" | "agent" | "http" | "sql" | "docker" | "browser";

export interface PanelState {
  id: string;
  type: PanelType;
  x: number; y: number; w: number; h: number;
  title: string;
  props: Record<string, any>;
}

/** Versión del formato del layout. 1 = sin campo (antes de las pestañas de terminal y los enlaces); 2 = actual */
export const LAYOUT_VERSION = 2;

export interface Layout {
  version?: number;
  panels: PanelState[];
  links?: [string, string][];
  view: { x: number; y: number; zoom: number };
}

const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);

/** Lleva un layout de cualquier versión anterior al formato actual, descartando lo que no se pueda aprovechar */
export function migrateLayout(raw: any): Layout {
  const src = raw && typeof raw === "object" ? raw : {};
  const seen = new Set<string>();
  const panels: PanelState[] = [];
  for (const p of Array.isArray(src.panels) ? src.panels : []) {
    if (!p || typeof p.id !== "string" || typeof p.type !== "string" || seen.has(p.id)) continue;
    seen.add(p.id);
    const props: Record<string, any> = p.props && typeof p.props === "object" && !Array.isArray(p.props) ? { ...p.props } : {};
    if (p.type === "terminal") {
      const tabs = Array.isArray(props.tabs) ? props.tabs.filter((n: unknown) => Number.isInteger(n) && (n as number) >= 0) : [];
      props.tabs = tabs.length ? tabs : [0];
      props.active = props.tabs.includes(props.active) ? props.active : props.tabs[0];
      if (props.view !== "split") props.view = "tabs";
    }
    panels.push({ id: p.id, type: p.type, x: num(p.x, 0), y: num(p.y, 0), w: Math.max(120, num(p.w, 480)), h: Math.max(80, num(p.h, 360)), title: typeof p.title === "string" ? p.title : p.type, props });
  }
  const links = (Array.isArray(src.links) ? src.links : []).filter((l: unknown) => Array.isArray(l) && l.length === 2 && seen.has(l[0]) && seen.has(l[1]) && l[0] !== l[1]) as [string, string][];
  const v = src.view && typeof src.view === "object" ? src.view : {};
  return { version: LAYOUT_VERSION, panels, links, view: { x: num(v.x, 0), y: num(v.y, 0), zoom: Math.min(4, Math.max(0.1, num(v.zoom, 1))) } };
}

export const clientId = Math.random().toString(36).slice(2, 10);
export const uid = () => Math.random().toString(36).slice(2, 10);

export async function saveLayout(name: string, l: Layout) {
  const r = await fetch(`/api/layout/${encodeURIComponent(name)}`, {
    method: "PUT", headers: { "content-type": "application/json", "x-kern-client": clientId }, body: JSON.stringify({ ...l, version: LAYOUT_VERSION }),
  });
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as any)?.error ?? "no se pudo guardar el layout");
}
/** null solo si no existe; si no se puede leer, da error (tratarlo como vacío acabaría guardando un lienzo en blanco encima) */
export async function loadLayout(name: string): Promise<Layout | null> {
  const r = await fetch(`/api/layout/${encodeURIComponent(name)}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as any)?.error ?? "no se pudo leer el layout");
  return migrateLayout(await r.json());
}
export async function listLayouts(): Promise<string[]> {
  return (await fetch("/api/layouts")).json();
}
