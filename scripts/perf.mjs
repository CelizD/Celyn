// Mide el rendimiento con muchos paneles abiertos: npm run perf [-- --panels=30 --terminals=12]
import { startDaemon, openApp } from "../e2e/helpers.mjs";

const arg = (n, d) => Number((process.argv.find((a) => a.startsWith(`--${n}=`)) ?? "").split("=")[1] || d);
const total = arg("panels", 30), terms = Math.min(arg("terminals", 12), total);
const s = await startDaemon({ port: 7792 });
const app = await openApp(s.url);
try {
  const t0 = Date.now();
  await app.page.evaluate(([total, terms]) => {
    for (let i = 0; i < total; i++) {
      const p = window.kern.newPanel(i < terms ? "terminal" : "notes", {}, i < terms ? `t${i}` : `n${i}`);
      const st = [...window.kern.panels.values()].at(-1).state;
      Object.assign(st, { x: (i % 6) * 520, y: Math.floor(i / 6) * 400, w: 500, h: 380 });
      [...window.kern.panels.values()].at(-1).layout();
      void p;
    }
  }, [total, terms]);
  await app.page.waitForFunction((n) => document.querySelectorAll(".panel").length >= n, total);
  if (terms) await app.page.waitForFunction((n) => document.querySelectorAll(".xterm").length >= n, terms, { timeout: 60000 });
  const createMs = Date.now() - t0;
  // arrastra el lienzo durante 120 fotogramas y mide cada uno
  const frames = await app.page.evaluate(() => new Promise((resolve) => {
    const out = []; let last = performance.now(), i = 0;
    const step = (now) => {
      out.push(now - last); last = now;
      window.kern.canvas.set(-i * 12, -i * 6, 0.5 + (i % 40) / 80);
      if (++i < 120) requestAnimationFrame(step); else resolve(out.slice(2));
    };
    requestAnimationFrame(step);
  }));
  const avg = frames.reduce((a, b) => a + b, 0) / frames.length, max = Math.max(...frames);
  const p95 = [...frames].sort((a, b) => a - b)[Math.floor(frames.length * 0.95)];
  const heap = await app.page.evaluate(() => (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null));
  console.log(JSON.stringify({ paneles: total, terminales: terms, creacion_s: +(createMs / 1000).toFixed(1), fotograma_medio_ms: +avg.toFixed(1), fotograma_p95_ms: +p95.toFixed(1), fotograma_max_ms: +max.toFixed(1), fps_aprox: Math.round(1000 / avg), memoria_js_mb: heap }, null, 2));
} finally { await app.browser.close(); s.stop(); }
