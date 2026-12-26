// Bulletin Board Publik: append-only, berantai hash, tanpa identitas & tanpa waktu kirim.
import { sha, fail } from "./util.js";
import { dbPemilu } from "./ruang.js";
import { canonical } from "../shared/crypto.js";

const db = dbPemilu("bulletin.db", `
  CREATE TABLE IF NOT EXISTS entries (
    seq INTEGER PRIMARY KEY,
    type TEXT NOT NULL,
    data TEXT NOT NULL,
    prev_hash TEXT NOT NULL,
    entry_hash TEXT NOT NULL UNIQUE
  );
  CREATE TRIGGER IF NOT EXISTS no_update BEFORE UPDATE ON entries BEGIN SELECT RAISE(ABORT, 'append-only'); END;
  CREATE TRIGGER IF NOT EXISTS no_delete BEFORE DELETE ON entries BEGIN SELECT RAISE(ABORT, 'append-only'); END;
`);

const row = (r) => ({ ...r, data: JSON.parse(r.data) });

export function append(type, data, ruang) {
  const last = db(ruang).prepare("SELECT seq, entry_hash FROM entries ORDER BY seq DESC LIMIT 1").get();
  const e = { seq: (last?.seq ?? 0) + 1, type, data, prev_hash: last?.entry_hash ?? "0".repeat(64) };
  const entry_hash = sha(canonical(e));
  db(ruang).prepare("INSERT INTO entries VALUES (?,?,?,?,?)").run(e.seq, type, JSON.stringify(data), e.prev_hash, entry_hash);
  return { ...e, entry_hash };
}
export const all = (ruang) => db(ruang).prepare("SELECT * FROM entries ORDER BY seq").all().map(row);
export const first = (type, ruang) => {
  const r = db(ruang).prepare("SELECT * FROM entries WHERE type = ? ORDER BY seq LIMIT 1").get(type);
  return r && row(r);
};
export const count = (type, ruang) => db(ruang).prepare("SELECT COUNT(*) n FROM entries WHERE type = ?").get(type).n;
export function assertNewBallot(hash) {
  if (db().prepare("SELECT 1 FROM entries WHERE type='surat_suara' AND json_extract(data,'$.tracking_hash') = ?").get(hash))
    fail(409, "Surat suara ini sudah pernah dicatat.");
}
