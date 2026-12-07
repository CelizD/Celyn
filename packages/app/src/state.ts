export type PanelType = string;
export type KnownPanelType = "terminal" | "notes" | "editor" | "git" | "zone" | "agent" | "http" | "sql" | "docker" | "browser";

export interface PanelState {
  id: string;
  type: PanelType;
  x: number; y: number; w: number; h: number;
  title: string;
  props: Record<string, any>;
}

export interface Layout {
  panels: PanelState[];
  links?: [string, string][];
  view: { x: number; y: number; zoom: number };
}

export const clientId = Math.random().toString(36).slice(2, 10);
export const uid = () => Math.random().toString(36).slice(2, 10);

export async function saveLayout(name: string, l: Layout) {
  await fetch(`/api/layout/${encodeURIComponent(name)}`, {
    method: "PUT", headers: { "content-type": "application/json", "x-kern-client": clientId }, body: JSON.stringify(l),
  });
}
export async function loadLayout(name: string): Promise<Layout | null> {
  const r = await fetch(`/api/layout/${encodeURIComponent(name)}`);
  return r.ok ? r.json() : null;
}
export async function listLayouts(): Promise<string[]> {
  return (await fetch("/api/layouts")).json();
}
