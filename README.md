# Kern

Lienzo infinito de trabajo: terminales reales (node-pty), editores (Monaco), notas, con sesiones persistentes.

```bash
npm install
npm run dev   # daemon :7777 + app http://localhost:5173
```

- `Ctrl/Cmd+K`: command palette (crear paneles, layouts, buscar, ir a panel)
- Arrastra el fondo para mover; `Ctrl`+rueda para zoom
- Las PTY viven en el daemon: recargar la página re-adjunta las terminales con su historial
- Layouts en `~/.kern/layouts` (`KERN_HOME` para cambiarlo)

## Fase 2
- **Zonas** (`Ctrl+Shift+Z`): rectángulos con nombre; los paneles dentro se mueven y se colapsan con la zona (▾). Doble clic en el título para renombrar.
- **Panel git** (`Ctrl+Shift+G`): status, diff coloreado y últimos commits; escribe la ruta del repo.
- **Minimapa** (`Ctrl+Shift+M`): clic para saltar.
- **Modo focus** (`Ctrl+Shift+F`, `Esc` para salir).
- **Atajos configurables**: paleta → "Configurar atajos…" (JSON, se guarda en localStorage).
