// Plugin de ejemplo: cópialo a ~/.kern/plugins/ y recarga Celyn.
// Añade una acción a la paleta y un tipo de panel nuevo ("clock").
export default function (kern) {
  kern.registerPanel("clock", () => {
    const el = document.createElement("div");
    el.style.cssText = "display:grid;place-items:center;height:100%;font:600 32px ui-monospace,monospace";
    const tick = () => (el.textContent = new Date().toLocaleTimeString());
    tick();
    const t = setInterval(tick, 1000);
    return { el, dispose: () => clearInterval(t), searchText: () => el.textContent };
  });
  kern.registerAction("Nuevo reloj (plugin)", () => kern.newPanel("clock", {}, "reloj"));
}
