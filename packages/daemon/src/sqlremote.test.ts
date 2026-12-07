import { describe, it, expect } from "vitest";
import { sqlQuery } from "./tools.js";

// Estas pruebas necesitan servidores reales: se activan con KERN_TEST_PG / KERN_TEST_MYSQL (URL de conexión)
const pg = process.env.KERN_TEST_PG, my = process.env.KERN_TEST_MYSQL;

describe.skipIf(!pg)("postgres", () => {
  it("crea, inserta y consulta", async () => {
    await sqlQuery(pg!, "DROP TABLE IF EXISTS kt; CREATE TABLE kt (id int, n text)");
    const w = await sqlQuery(pg!, "INSERT INTO kt VALUES (1,'uno'),(2,'dos')");
    expect(w.changes).toBe(2);
    const r = await sqlQuery(pg!, "SELECT * FROM kt ORDER BY id");
    expect(r.columns).toEqual(["id", "n"]);
    expect(r.rows[1]).toEqual({ id: 2, n: "dos" });
  });
});
describe.skipIf(!my)("mysql", () => {
  it("crea, inserta y consulta", async () => {
    await sqlQuery(my!, "DROP TABLE IF EXISTS kt");
    await sqlQuery(my!, "CREATE TABLE kt (id int, n text)");
    expect((await sqlQuery(my!, "INSERT INTO kt VALUES (1,'uno'),(2,'dos')")).changes).toBe(2);
    const r = await sqlQuery(my!, "SELECT * FROM kt ORDER BY id");
    expect(r.rows[1]).toEqual({ id: 2, n: "dos" });
  });
  it("no filtra la contraseña en los errores", async () => {
    await expect(sqlQuery("mysql://k:SECRETO123@127.0.0.1:3377/kt", "SELECT * FROM no_existe")).rejects.not.toThrow(/SECRETO123/);
  });
});
