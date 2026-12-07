import type { PanelContent } from "../panel";

export function createZone(): PanelContent {
  const el = document.createElement("div");
  el.style.cssText = "width:100%;height:100%";
  return { el };
}
