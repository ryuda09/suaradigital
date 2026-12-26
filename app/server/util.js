import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const DATA = process.env.DATA_DIR || join(ROOT, "data");

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export const fail = (status, message, code) => {
  throw new HttpError(status, message, code);
};

export function openDb(name, schema, dir = DATA) {
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(join(dir, name));
  db.exec("PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;");
  db.exec(schema);
  return db;
}

export function transaction(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export const token = () => randomBytes(32).toString("hex");
export const sha = (s) => createHash("sha256").update(s).digest("hex");

export function hashSecret(secret) {
  const salt = randomBytes(16);
  return salt.toString("hex") + ":" + scryptSync(secret, salt, 32).toString("hex");
}
export function checkSecret(secret, stored) {
  const [salt, hash] = stored.split(":");
  return timingSafeEqual(scryptSync(secret, Buffer.from(salt, "hex"), 32), Buffer.from(hash, "hex"));
}

/** Pembatas percobaan sederhana di memori. */
export function limiter(max, windowMs) {
  const hits = new Map();
  return {
    check(key) {
      const h = hits.get(key);
      if (h && h.until > Date.now() && h.n >= max) fail(429, "Terlalu banyak percobaan. Coba lagi beberapa menit lagi.");
    },
    hit(key) {
      const h = hits.get(key);
      if (!h || h.until <= Date.now()) hits.set(key, { n: 1, until: Date.now() + windowMs });
      else h.n++;
    },
    clear: (key) => hits.delete(key),
  };
}
