/** Visita guiada de primer uso: tres pasos, se puede saltar y se recuerda que ya se vio. */
const STEPS: { title: string; text: string }[] = [
  { title: "Bienvenido a Celyn", text: "Es un lienzo infinito para trabajar: cada terminal, nota, editor o panel de git es una ventana que colocas donde quieras. Arrastra el fondo para moverte y usa la rueda o pellizca para acercar." },
  { title: "Ctrl+K lo hace todo", text: "Pulsa Ctrl+K (o el campo grande de la bienvenida) y escribe lo que quieres: «terminal», «git», «problemas», «tests»… También encuentras ahí layouts, plantillas, cuentas y ajustes." },
  { title: "El menú lateral", text: "El botón de arriba a la izquierda (o Ctrl+B) abre la barra lateral: crea paneles con un clic, salta entre los abiertos y cambia de layout o de tema. Tus terminales siguen vivas aunque cierres la ventana." },
];

export function showTour(onDone?: () => void) {
  if (document.getElementById("tour")) return;
  let i = 0;
  const veil = document.createElement("div");
  veil.id = "tour";
  veil.setAttribute("role", "dialog"); veil.setAttribute("aria-modal", "true"); veil.setAttribute("aria-label", "Visita guiada");
  veil.innerHTML = `<div class="tour-card"><div class="tour-step"></div><h2></h2><p></p><div class="tour-actions"><button class="skip" type="button">Saltar</button><span style="flex:1"></span><button class="next primary" type="button"></button></div></div>`;
  const q = <T extends HTMLElement>(s: string) => veil.querySelector<T>(s)!;
  const close = () => { veil.remove(); document.removeEventListener("keydown", onKey, true); localStorage.setItem("kern.tourDone", "1"); onDone?.(); };
  const draw = () => {
    q(".tour-step").textContent = `Paso ${i + 1} de ${STEPS.length}`;
    q("h2").textContent = STEPS[i].title; q("p").textContent = STEPS[i].text;
    q(".next").textContent = i === STEPS.length - 1 ? "Empezar" : "Siguiente";
    q(".skip").style.visibility = i === STEPS.length - 1 ? "hidden" : "visible";
  };
  const next = () => { if (i >= STEPS.length - 1) close(); else { i++; draw(); } };
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } else if (e.key === "Enter") { e.stopPropagation(); e.preventDefault(); next(); } };
  q(".next").onclick = next; q(".skip").onclick = close;
  document.addEventListener("keydown", onKey, true);
  document.body.append(veil); draw(); q<HTMLButtonElement>(".next").focus();
}

/** Muestra la visita automáticamente solo la primera vez (nunca bajo automatización) */
export const maybeTour = () => { if (!localStorage.getItem("kern.tourDone") && !navigator.webdriver) showTour(); };
