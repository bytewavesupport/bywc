import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

const queues = new Map();
const locks = (file, task) => {
  const prev = queues.get(file) || Promise.resolve();
  const next = prev.then(task, task);
  queues.set(
    file,
    next.catch(() => {})
  );
  return next;
};

export function makeStore(contentDir, auditDir) {
  fs.mkdirSync(contentDir, { recursive: true });
  fs.mkdirSync(path.join(auditDir, "private"), { recursive: true });
  const file = (n) => path.join(contentDir, n);

  async function read(name, fallback) {
    try {
      return JSON.parse(await fsp.readFile(file(name), "utf8"));
    } catch (e) {
      if (e.code === "ENOENT") return fallback;
      throw new Error(`content file ${name} is unreadable: ${e.message}`);
    }
  }

  async function write(name, data) {
    return locks(file(name), async () => {
      const tmp = `${file(name)}.${process.pid}.tmp`;
      await fsp.writeFile(tmp, JSON.stringify(data, null, 2) + "\n", { mode: 0o640 });
      await fsp.rename(tmp, file(name));
      return data;
    });
  }

  async function audit(entry) {
    const p = path.join(auditDir, "private", "activity.json");
    return locks(p, async () => {
      const log = await fsp
        .readFile(p, "utf8")
        .then(JSON.parse)
        .catch(() => []);
      log.unshift(entry);
      await fsp.writeFile(p, JSON.stringify(log.slice(0, 5000), null, 2), { mode: 0o600 });
    });
  }
  const readAudit = async (limit = 200) =>
    (
      await fsp
        .readFile(path.join(auditDir, "private", "activity.json"), "utf8")
        .then(JSON.parse)
        .catch(() => [])
    ).slice(0, limit);

  async function readPrivate(name, fallback) {
    const p = path.join(auditDir, "private", name);
    return locks(p, () =>
      fsp
        .readFile(p, "utf8")
        .then(JSON.parse)
        .catch((e) => (e.code === "ENOENT" ? fallback : Promise.reject(e)))
    );
  }
  async function writePrivate(name, data) {
    const p = path.join(auditDir, "private", name);
    return locks(p, async () => {
      await fsp.writeFile(p, JSON.stringify(data, null, 2), { mode: 0o600 });
      return data;
    });
  }

  return { read, write, audit, readAudit, readPrivate, writePrivate, paths: { contentDir, auditDir } };
}
