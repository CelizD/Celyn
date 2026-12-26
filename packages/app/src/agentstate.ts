/** Estado de un agente en palabras: el mismo texto en su panel, en la barra lateral y en el celular */
export type AgentStatus = "working" | "waiting" | "idle" | "done";
export const AGENT_STATE: Record<AgentStatus, { text: string; dot: "ok" | "warn" | "idle" | "off" }> = {
  working: { text: "Trabajando", dot: "ok" },
  waiting: { text: "Esperando tu permiso", dot: "warn" },
  idle: { text: "En pausa", dot: "idle" },
  done: { text: "Terminado", dot: "off" },
};
