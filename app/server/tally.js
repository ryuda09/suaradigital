// Tally & Mixing Service. Baru bisa jalan setelah pemilu ditutup dan cukup pemegang kunci hadir.
import { randomInt } from "node:crypto";
import { transaction, fail, sha } from "./util.js";
import { dbPemilu } from "./ruang.js";
import { aggregate, partialDecrypt, combine, canonical } from "../shared/crypto.js";
import * as board from "./board.js";
import * as collector from "./collector.js";
import { dptCounts } from "./auth.js";
import { election, isClosed, state, openShare, SEMUA } from "./election.js";

const db = dbPemilu("tally.db", `
  CREATE TABLE IF NOT EXISTS inner_ballots (tracking_hash TEXT PRIMARY KEY, amplop_dalam TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY CHECK (id=1), bundle TEXT NOT NULL);
`);

export function close() {
  if (board.first("penutupan")) fail(409, "Pemungutan suara sudah ditutup.");
  board.append("penutupan", { surat_suara_tercatat: board.count("surat_suara") });
  return { ok: true };
}

const jumlahDpt = () => {
  const n = dptCounts();
  return Object.fromEntries(election.contests.map((c) =>
    [c.dapil_id, c.dapil_id === SEMUA ? Object.values(n).reduce((a, b) => a + b, 0) : n[c.dapil_id] ?? 0]));
};

function deEnvelope() {
  const inner = collector.activeInner();
  if (!inner.length) return;
  for (let i = inner.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [inner[i], inner[j]] = [inner[j], inner[i]];
  }
  transaction(db(), () => {
    for (const b of inner) db().prepare("INSERT OR IGNORE INTO inner_ballots VALUES (?,?)").run(b.tracking_hash, JSON.stringify(b));
  });
  collector.destroyEnvelopes();
}

let running = false;
export const sedangMenghitung = () => running;
export async function run({ trustees = [] }) {
  if (state() === "dihitung") fail(409, "Hasil sudah dihitung.");
  if (!isClosed()) fail(409, "Tutup pemungutan suara terlebih dahulu.");
  if (running) fail(409, "Penghitungan sedang berjalan.");
  if (!Array.isArray(trustees) || new Set(trustees.map((t) => t?.id)).size !== trustees.length) fail(400, "Daftar pemegang kunci tidak valid.");
  const shares = trustees.map((t) => {
    const known = election.trustees.find((x) => x.id === t?.id) ?? fail(400, "Pemegang kunci tidak dikenal.");
    return openShare(known.id, String(t.passphrase ?? "")) ?? fail(403, `Frasa sandi ${known.name} salah.`);
  });
  if (shares.length < election.threshold) fail(403, `Minimal ${election.threshold} pemegang kunci harus hadir.`);

  running = true;
  try {
    if (!board.first("penutupan")) close(); // tutup otomatis karena waktu habis
    deEnvelope();
    const ballots = db().prepare("SELECT amplop_dalam FROM inner_ballots ORDER BY rowid").all().map((r) => JSON.parse(r.amplop_dalam));
    const contests = [];
    for (const c of election.contests) {
      const ids = c.candidates.map((k) => k.id);
      const mine = ballots.filter((b) => b.dapil_id === c.dapil_id);
      const agg = aggregate(mine, ids);
      const partials = {}, totals = {};
      for (const id of ids) {
        partials[id] = [];
        for (const s of shares) partials[id].push(await partialDecrypt(agg[id], s, `${election.election_id}|${c.dapil_id}|${id}`));
        totals[id] = combine(agg[id], partials[id], mine.length);
      }
      contests.push({ dapil_id: c.dapil_id, ballots: mine.length, aggregate: agg, partials, totals });
    }
    const bundle = { election, ballots, contests };
    transaction(db(), () => {
      db().prepare("INSERT OR REPLACE INTO audit VALUES (1,?)").run(JSON.stringify(bundle));
      board.append("hasil", {
        audit_hash: sha(canonical(bundle)),
        dihitung_pada: new Date().toISOString(),
        dpt: jumlahDpt(),
        pemegang_kunci: shares.map((s) => s.id),
        totals: Object.fromEntries(contests.map((c) => [c.dapil_id, c.totals])),
      });
    });
    return { ok: true };
  } finally {
    running = false;
  }
}

/** Ringkasan hasil untuk umum. Sebelum dihitung hanya berisi status, tanpa angka sementara. */
export function hasil(ruang) {
  const election = board.first("pembukaan", ruang).data;
  const dasar = { election_id: election.election_id, state: state(ruang), name: election.name, closes_at: election.closes_at, now: Date.now() };
  const entri = board.first("hasil", ruang);
  if (!entri) return dasar;
  const { totals, dpt = {}, dihitung_pada = null, pemegang_kunci = [], audit_hash } = entri.data;
  const contests = election.contests.map((c) => ({
    ...c, totals: totals[c.dapil_id], dpt: dpt[c.dapil_id] ?? null,
    suara: Object.values(totals[c.dapil_id]).reduce((a, b) => a + b, 0),
  }));
  const suara = contests.reduce((a, c) => a + c.suara, 0);
  return {
    ...dasar, contests, suara, dihitung_pada, audit_hash, entri: entri.seq,
    dpt: contests.every((c) => c.dpt !== null) ? contests.reduce((a, c) => a + c.dpt, 0) : null,
    digantikan: board.count("surat_suara", ruang) - suara,
    pemegang_kunci: election.trustees.filter((t) => pemegang_kunci.includes(t.id)).map((t) => t.name),
  };
}

export function auditBundle(ruang) {
  const r = db(ruang).prepare("SELECT bundle FROM audit").get();
  return r ? JSON.parse(r.bundle) : fail(404, "Hasil belum dihitung.");
}
