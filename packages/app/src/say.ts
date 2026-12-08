// Cualquier parte de Celyn puede avisar a Voran sin conocerlo: say("texto", "ok" | "error" | "info")
export type Mood = "info" | "ok" | "error";
export const say = (text: string, mood: Mood = "info") => window.dispatchEvent(new CustomEvent("kern:say", { detail: { text, mood } }));
