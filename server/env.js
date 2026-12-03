import { config } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "..");
config({ path: path.join(ROOT, ".env"), quiet: true });
