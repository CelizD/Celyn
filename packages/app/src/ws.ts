type Handler = (msg: any) => void;

class Socket {
  private ws!: WebSocket;
  private handlers = new Map<string, Handler>();
  private commandHandler: Handler = () => {};
  private queue: string[] = [];
  private onOpen: Array<() => void> = [];

  constructor() { this.connect(); }

  private connect() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    this.ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws.onopen = () => {
      this.queue.forEach((q) => this.ws.send(q));
      this.queue = [];
      this.onOpen.forEach((f) => f());
    };
    this.ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === "command") this.commandHandler(m);
      else this.handlers.get(m.id)?.(m);
    };
    this.ws.onclose = () => setTimeout(() => this.connect(), 1000);
  }

  send(o: unknown) {
    const s = JSON.stringify(o);
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(s);
    else this.queue.push(s);
  }
  onCommand(h: Handler) { this.commandHandler = h; }
  subscribe(id: string, h: Handler) { this.handlers.set(id, h); }
  unsubscribe(id: string) { this.handlers.delete(id); }
  /** called on every (re)connection */
  onReconnect(f: () => void) { this.onOpen.push(f); }
}

export const socket = new Socket();
