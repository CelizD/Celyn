import { defineConfig } from "vitest/config";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

// Las pruebas nunca tocan ~/.kern: cada ejecución usa una carpeta temporal propia
const home = fs.mkdtempSync(path.join(os.tmpdir(), "kern-vitest-"));
export default defineConfig({ test: { env: { KERN_HOME: home } } });
