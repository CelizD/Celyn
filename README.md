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

## Fase 3 — Agentes
Paleta (`Ctrl+K`):
- **Lanzar agente…** / **varios en paralelo**: pide repo, rol, agente (`claude`, `codex`, `aider` o comando propio con `$KERN_PROMPT`) y tarea. Cada agente corre en su propio `git worktree` (rama `kern/<id>`, en `~/.kern/worktrees`).
- El panel del agente muestra su estado (trabajando / esperando aprobación / inactivo / terminado) y alterna entre **Terminal** y **Diff**. En Diff apruebas (stage) o rechazas (revierte) cada bloque; **Commit** confirma lo aprobado; **Eliminar** borra el worktree.
- **Roles**: implementacion, tests, seguridad, documentacion, libre.
- **Memoria compartida**: `~/.kern/memory.md` (variable `$KERN_MEMORY`); se abre desde la paleta y se indica a cada agente en su prompt.
- **Contexto por panel**: "Enviar contexto del panel activo a: <agente>" escribe en su terminal el archivo/nota/terminal que estás mirando.
- Comando por defecto: `KERN_AGENT_CMD` (por defecto `claude "$KERN_PROMPT"`). El repo necesita al menos un commit.
