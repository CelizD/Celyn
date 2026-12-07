// Puente de depuración para Python: usa el módulo bdb de la biblioteca estándar (sin instalar nada)
// y habla con el daemon por un socket local con una línea de JSON por mensaje.
export const PY_DEBUG_SCRIPT = String.raw`
import bdb, json, os, queue, socket, sys, threading, traceback

port = int(sys.argv[1]); script = sys.argv[2]; sys.argv = [script] + sys.argv[3:]
sock = socket.create_connection(("127.0.0.1", port))
rd = sock.makefile("r", encoding="utf-8"); wr = sock.makefile("w", encoding="utf-8")

def send(msg):
    wr.write(json.dumps(msg) + "\n"); wr.flush()

def short(v):
    try:
        s = repr(v)
    except Exception as e:
        s = "<error: %s>" % e
    return s if len(s) <= 200 else s[:200] + "..."

def vars_of(d):
    out = []
    for k, v in list(d.items())[:80]:
        if k.startswith("__") and k.endswith("__"): continue
        if isinstance(v, type(sys)): continue
        out.append({"name": k, "value": short(v), "type": type(v).__name__})
    return out

cmds = queue.Queue()
paused = threading.Event()

def reader():
    # Lee al daemon en un hilo aparte para atender órdenes aunque el programa esté corriendo
    for line in rd:
        m = json.loads(line)
        if not paused.is_set() and m["cmd"] in ("breaks", "pause"):
            apply_live(m)
        else:
            cmds.put(m)
    cmds.put({"cmd": "stop"})

def apply_breaks(m):
    dbg.clear_all_breaks()
    for fl, lines in m["files"].items():
        for ln in lines: dbg.set_break(dbg.canonic(fl), int(ln))

def apply_live(m):
    if m["cmd"] == "breaks": apply_breaks(m)
    elif m["cmd"] == "pause": dbg.set_step()  # se detiene en la siguiente línea que ejecute el hilo principal

class Dbg(bdb.Bdb):
    def __init__(self):
        super().__init__(skip=["bdb", "importlib*", "threading", "runpy", "codecs", "encodings*"])
        self.frames = []
        self.first = True

    def set_continue(self):
        # como bdb, pero sin apagar el rastreo cuando no hay puntos de parada: así se puede pausar o añadir uno con el programa corriendo
        self._set_stopinfo(self.botframe, None, -1)

    def user_call(self, frame, arg):
        pass

    def user_line(self, frame):
        stack = []
        f = frame
        while f is not None:
            fn = f.f_code.co_filename
            if not fn.startswith("<") and "bdb.py" not in fn:
                stack.append(f)
            f = f.f_back
        self.frames = stack
        if not stack: return self.set_continue()
        top = stack[0]
        scopes = [{"name": "Local", "vars": vars_of(top.f_locals)}]
        if top.f_globals is not top.f_locals:
            scopes.append({"name": "Global", "vars": vars_of(top.f_globals)})
        reason = "Break on start" if self.first else ("other" if self.get_break(self.canonic(top.f_code.co_filename), top.f_lineno) else "step")
        self.first = False
        send({"ev": "paused", "reason": reason,
              "frames": [{"fn": x.f_code.co_name if x.f_code.co_name != "<module>" else "(módulo)", "file": x.f_code.co_filename, "line": x.f_lineno} for x in stack],
              "scopes": scopes})
        self.wait_cmd()

    def user_return(self, frame, value):
        pass

    def user_exception(self, frame, exc):
        pass

    def wait_cmd(self):
        paused.set()
        while True:
            m = cmds.get()
            c = m["cmd"]
            if c in ("continue", "next", "step", "out"): paused.clear()
            if c == "continue": self.set_continue(); return
            if c == "next": self.set_next(self.frames[0]); return
            if c == "step": self.set_step(); return
            if c == "out": self.set_return(self.frames[0]); return
            if c == "breaks":
                apply_breaks(m)
            elif c == "pause":
                pass
            elif c == "eval":
                try:
                    fr = self.frames[int(m.get("frame", 0))]
                    res = short(eval(m["expr"], fr.f_globals, fr.f_locals))
                except BaseException as e:
                    res = "Error: %s: %s" % (type(e).__name__, e)
                send({"ev": "result", "id": m["id"], "result": res})
            elif c == "stop":
                self.set_quit(); return

dbg = Dbg()
threading.Thread(target=reader, daemon=True).start()
code = 0
try:
    sys.path.insert(0, os.path.dirname(script))
    src = open(script, "rb").read()
    g = {"__name__": "__main__", "__file__": script, "__builtins__": __builtins__}
    dbg.set_step()
    dbg.run(compile(src, script, "exec"), g)
except SystemExit as e:
    code = e.code if isinstance(e.code, int) else (0 if e.code is None else 1)
except bdb.BdbQuit:
    code = 0
except BaseException:
    traceback.print_exc(); code = 1
send({"ev": "exited", "code": code})
sys.stdout.flush()
os._exit(code)
`;
