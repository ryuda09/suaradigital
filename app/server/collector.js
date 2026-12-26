// Ballot Collector Service (DB 2). Melihat siapa yang mengirim (voter_ref), bukan isi pilihannya.
import { transaction, fail } from "./util.js";
import { dbPemilu } from "./ruang.js";
import { verifyBallot, trackingCode } from "../shared/crypto.js";
import * as auth from "./auth.js";
import * as board from "./board.js";
import { election, contest, isClosed } from "./election.js";

const db = dbPemilu("ballots.db", `
  CREATE TABLE IF NOT EXISTS envelopes (
    id INTEGER PRIMARY KEY,
    voter_ref TEXT NOT NULL, dapil_id TEXT NOT NULL,
    timestamp TEXT NOT NULL, voter_signature TEXT NOT NULL,     -- amplop luar
    tracking_hash TEXT NOT NULL UNIQUE, amplop_dalam TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('active','superseded'))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS satu_suara_aktif ON envelopes(voter_ref) WHERE status='active';
  CREATE TABLE IF NOT EXISTS participation (voter_ref TEXT PRIMARY KEY);
`);

const assertOpen = () => isClosed() && fail(403, "Masa pemungutan suara sudah ditutup.");
const assertPemilu = (id) => id === election.election_id || fail(409, "Panitia sudah memulai pemilu baru. Suara ini belum tercatat, silakan pilih lagi.", "berganti");

export async function submit({ amplop_luar: outer } = {}) {
  assertOpen();
  const inner = outer?.amplop_dalam;
  if (!inner || typeof inner !== "object") fail(400, "Format amplop tidak valid.");
  assertPemilu(inner.election_id);
  const pemilih = await auth.verifyEnvelope({
    session_token: outer.session_token,
    key_id: outer.key_id,
    voter_signature: outer.voter_signature,
    signed: {
      election_id: election.election_id, dapil_id: outer.dapil_id,
      timestamp: outer.timestamp, tracking_hash: inner.tracking_hash,
    },
  });
  const { voter_ref } = pemilih, { dapil_id, candidates } = contest(pemilih.dapil_id);
  if (outer.dapil_id !== dapil_id) fail(403, "Surat suara bukan untuk dapil Anda.");
  const valid = await verifyBallot(inner, {
    electionId: election.election_id, dapilId: dapil_id,
    candidateIds: candidates.map((c) => c.id), publicKey: election.public_key,
  });
  if (!valid) fail(422, "Bukti validitas surat suara (ZKP) tidak sah.");

  // Dari sini sinkron, sehingga tidak bisa diselingi permintaan lain.
  assertPemilu(inner.election_id);
  assertOpen();
  board.assertNewBallot(inner.tracking_hash);
  const { election_id, encrypted_ballot, zero_knowledge_proof, tracking_hash } = inner;
  const revote = transaction(db(), () => {
    const r = db().prepare("UPDATE envelopes SET status='superseded' WHERE voter_ref=? AND status='active'").run(voter_ref);
    db().prepare("INSERT INTO envelopes (voter_ref,dapil_id,timestamp,voter_signature,tracking_hash,amplop_dalam,status) VALUES (?,?,?,?,?,?,'active')")
      .run(voter_ref, dapil_id, new Date().toISOString(), outer.voter_signature, tracking_hash,
        JSON.stringify({ election_id, dapil_id, encrypted_ballot, zero_knowledge_proof, tracking_hash }));
    db().prepare("INSERT OR IGNORE INTO participation VALUES (?)").run(voter_ref);
    board.append("surat_suara", { tracking_hash });
    return r.changes > 0;
  });
  return { tracking_hash, tracking_code: trackingCode(tracking_hash), revote };
}

/** Status milik pemilih sendiri. Setelah amplop dilepas, kode tidak bisa lagi ditautkan ke pemilih. */
export function receipt(voter_ref) {
  const e = db().prepare("SELECT tracking_hash FROM envelopes WHERE voter_ref=? AND status='active'").get(voter_ref);
  return {
    voted: !!db().prepare("SELECT 1 FROM participation WHERE voter_ref=?").get(voter_ref),
    tracking_hash: e?.tracking_hash ?? null,
    tracking_code: e ? trackingCode(e.tracking_hash) : null,
  };
}

export const stats = () => ({
  voters: db().prepare("SELECT COUNT(*) n FROM participation").get().n,
  per_dapil: Object.fromEntries(db().prepare("SELECT dapil_id, COUNT(*) n FROM envelopes WHERE status='active' GROUP BY dapil_id").all().map((r) => [r.dapil_id, r.n])),
});

/** Amplop dalam terakhir tiap pemilih, tanpa data luar. */
export const activeInner = () =>
  db().prepare("SELECT amplop_dalam FROM envelopes WHERE status='active'").all().map((r) => JSON.parse(r.amplop_dalam));

/** Buang permanen seluruh amplop luar (dan amplop yang digantikan). */
export const destroyEnvelopes = () => db().exec("DELETE FROM envelopes; VACUUM;");
