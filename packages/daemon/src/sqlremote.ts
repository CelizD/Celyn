// Clientes SQL remotos (Postgres y MySQL/MariaDB). Los drivers se cargan al usarse.
export const REMOTE_RE = /^(postgres(ql)?|mysql|mariadb):\/\//i;
export interface SqlResult { columns: string[]; rows: Record<string, unknown>[]; total: number; changes?: number }
const MAX_ROWS = 1000;

const plain = (v: unknown): unknown =>
  v === null || v === undefined ? null
  : v instanceof Date ? v.toISOString()
  : Buffer.isBuffer(v) ? `0x${v.toString("hex").slice(0, 64)}`
  : typeof v === "bigint" ? v.toString()
  : typeof v === "object" ? JSON.stringify(v)
  : v;
const normRows = (rows: Record<string, unknown>[]) => rows.slice(0, MAX_ROWS).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, plain(v)])));

/** Quita la contraseña de cualquier texto de error */
const scrub = (msg: string, url: string) => {
  let out = msg;
  try { const u = new URL(url); for (const s of [u.password, decodeURIComponent(u.password)]) if (s) out = out.split(s).join("***"); } catch {}
  return out;
};

export async function remoteQuery(url: string, query: string): Promise<SqlResult> {
  try {
    return /^postgres/i.test(url) ? await pgQuery(url, query) : await myQuery(url, query);
  } catch (e) {
    throw new Error(scrub(String((e as Error).message || e), url));
  }
}

async function pgQuery(url: string, query: string): Promise<SqlResult> {
  const { default: pg } = await import("pg");
  const c = new pg.Client({ connectionString: url, connectionTimeoutMillis: 8000, statement_timeout: 30000 });
  c.on("error", () => {}); // si el servidor corta la conexión, la consulta ya falla sola: sin esto caería el daemon
  await c.connect();
  try {
    const r: any = await c.query({ text: query, rowMode: "array" });
    const last = Array.isArray(r) ? r[r.length - 1] : r; // varias sentencias → la última
    const cols: string[] = (last.fields ?? []).map((f: any) => f.name);
    if (!cols.length) return { columns: [], rows: [], total: 0, changes: last.rowCount ?? 0 };
    const rows = (last.rows as unknown[][]).map((row) => Object.fromEntries(cols.map((n, i) => [n, row[i]])));
    return { columns: cols, rows: normRows(rows), total: rows.length };
  } finally { await c.end().catch(() => {}); }
}

async function myQuery(url: string, query: string): Promise<SqlResult> {
  const mysql = await import("mysql2/promise");
  const c = await mysql.createConnection({ uri: url.replace(/^mariadb:/i, "mysql:"), connectTimeout: 8000, rowsAsArray: true, dateStrings: false });
  c.on("error" as any, () => {});
  try {
    const [res, fields]: any = await c.query({ sql: query, timeout: 30000 });
    if (Array.isArray(fields) && fields.length && Array.isArray(res)) {
      const cols: string[] = fields.map((f: any) => f.name);
      const rows = (res as unknown[][]).map((row) => Object.fromEntries(cols.map((n, i) => [n, row[i]])));
      return { columns: cols, rows: normRows(rows), total: rows.length };
    }
    return { columns: [], rows: [], total: 0, changes: Number(res?.affectedRows ?? 0) };
  } finally { await c.end().catch(() => {}); }
}
