import { describe, it, expect } from "vitest";
import { findSummary, isAsking, VOICE_NOTE, Watch } from "../../app/src/agentvoice";

describe("voz de los agentes", () => {
  it("encuentra el último resumen aunque venga con adornos o partido en varias líneas", () => {
    expect(findSummary(["● Hecho", "  CELYN_VOZ: Arreglé el botón.", ""])).toBe("Arreglé el botón.");
    expect(findSummary(["**CELYN_VOZ:** Listo, `todo` pasa."])).toBe("Listo, todo pasa.");
    expect(findSummary(["● CELYN_VOZ: Cambié el inicio", "  y pasaron las pruebas.", "╭──────╮", "│ >    │"])).toBe("Cambié el inicio y pasaron las pruebas.");
    expect(findSummary(["CELYN_VOZ: uno", "", "CELYN_VOZ: dos"])).toBe("dos");
  });
  it("no confunde la petición, ni partida por el ancho, con la respuesta", () => {
    expect(findSummary([VOICE_NOTE])).toBeNull();
    for (let w = 20; w < 130; w++) expect(findSummary(VOICE_NOTE.match(new RegExp(`.{1,${w}}`, "g"))!)).toBeNull();
    expect(findSummary(["nada", "CELYN_VOZ:", ""])).toBeNull();
  });
  it("acorta lo que sería demasiado largo de escuchar", () => {
    const t = findSummary(["CELYN_VOZ: " + "Una frase de prueba. ".repeat(60)])!;
    expect(t.length).toBeLessThanOrEqual(400); expect(t.endsWith(".")).toBe(true);
  });
  it("reconoce los menús y preguntas de permiso, no una respuesta normal", () => {
    for (const r of ["❯ 1. Yes", "› 1) Allow", "Proceed? (y/n)", "Continue [Y/n]", " Esc to cancel", "Press Enter to continue"]) expect(isAsking(["texto", r])).toBe(true);
    for (const r of ["1. Primero cambié esto", "¿Quieres que siga?", "> ", "CELYN_VOZ: Listo."]) expect(isAsking([r])).toBe(false);
    expect(isAsking(["❯ 1. Yes", ...Array(20).fill("ya siguió")])).toBe(false);
  });
  it("cuenta el resultado una vez, avisa del permiso una vez y no repite un resumen viejo", () => {
    let w = new Watch("viejo", 0);
    expect(w.look({ status: "working", rows: ["CELYN_VOZ: nuevo"] }, 5000)).toBeNull();
    expect(w.look({ status: "idle", rows: ["CELYN_VOZ: viejo"] }, 6000)).toBeNull();
    expect(w.look({ status: "waiting", rows: ["❯ 1. Yes"] }, 7000)).toEqual({ kind: "asking" });
    expect(w.look({ status: "waiting", rows: ["❯ 1. Yes"] }, 8000)).toBeNull();
    expect(w.look({ status: "idle", rows: ["CELYN_VOZ: nuevo"] }, 9000)).toEqual({ kind: "result", text: "nuevo" });
    w = new Watch(null, 0);
    expect(w.look({ status: "idle", rows: [] }, 3000)).toBeNull();
    expect(w.look({ status: "idle", rows: [] }, 22_000)).toBeNull();
    expect(w.look({ status: "idle", rows: [] }, 23_000)).toEqual({ kind: "finished" });
    expect(new Watch(null, 0).look({ status: "done", rows: [] }, 2500)).toEqual({ kind: "finished" });
  });
});
