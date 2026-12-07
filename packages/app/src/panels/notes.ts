import type { PanelContent } from "../panel";

export function createNotes(props: Record<string, any>, onChange: () => void): PanelContent {
  const ta = document.createElement("textarea");
  ta.className = "notes-area";
  ta.placeholder = "Notas…";
  ta.value = props.text ?? "";
  ta.addEventListener("input", () => { props.text = ta.value; onChange(); });
  return { el: ta, focus: () => ta.focus(), searchText: () => ta.value };
}
