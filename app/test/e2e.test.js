// Alur penuh lewat HTTP terhadap server sungguhan dengan DB sementara.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";

const dir = mkdtempSync(join(tmpdir(), "suara-"));
process.env.DATA_DIR = dir;
process.env.PORT = "0";
process.env.RAHASIA = join(dir, "tidak-ada.json");
const { server } = await import("../server/index.js");
const X = await import("../shared/crypto.js");
const { CITIZENS } = await import("../server/seed.js");
if (!server.listening) await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

async function api(method, path, body, token) {
  const r = await fetch(base + path, { method, body: body && JSON.stringify(body), headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: r.status, ...{ data: await r.json() } };
}
const ok = async (...a) => { const r = await api(...a); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };

async function login(c) {
  const k = await ok("POST", "/api/auth/kyc/start", { nik: c.nik, kk: c.kk, contact: "081200001111" });
  await ok("POST", "/api/auth/kyc/otp", { kyc_id: k.kyc_id, otp: k.demo_otp });
  await ok("POST", "/api/auth/kyc/ktp", { kyc_id: k.kyc_id });
  return (await ok("POST", "/api/auth/kyc/liveness", { kyc_id: k.kyc_id })).token;
}
async function envelope(token, choice, tamper) {
  const b = await ok("GET", "/api/ballot", null, token);
  const inner = await X.encryptBallot({ electionId: b.election_id, dapilId: b.dapil_id, candidateIds: b.candidates.map((c) => c.id), choice, publicKey: b.public_key });
  if (tamper) await tamper(inner);
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const { key_id } = await ok("POST", "/api/auth/signing-key", { jwk: await crypto.subtle.exportKey("jwk", kp.publicKey) }, token);
  const timestamp = new Date().toISOString();
  const signed = { election_id: b.election_id, dapil_id: b.dapil_id, timestamp, tracking_hash: inner.tracking_hash };
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, kp.privateKey, new TextEncoder().encode(X.canonical(signed)));
  return { amplop_luar: { session_token: token, key_id, dapil_id: b.dapil_id, timestamp, voter_signature: X.toHex(new Uint8Array(sig)), amplop_dalam: inner } };
}
const send = (e) => api("POST", "/api/collector/ballots", e);

test("verifikasi masuk menolak data salah dan langkah yang dilompati", async () => {
  const [a, b] = CITIZENS;
  assert.equal((await api("POST", "/api/auth/kyc/start", { nik: a.nik, kk: b.kk, contact: "081200001111" })).status, 403);
  const minor = CITIZENS.find((c) => !c.dapil);
  assert.equal((await api("POST", "/api/auth/kyc/start", { nik: minor.nik, kk: minor.kk, contact: "081200001111" })).status, 403);
  const k = await ok("POST", "/api/auth/kyc/start", { nik: a.nik, tgl_lahir: a.tgl_lahir, contact: "a@contoh.id" });
  assert.equal((await api("POST", "/api/auth/kyc/liveness", { kyc_id: k.kyc_id })).status, 409);
  const wrong = k.demo_otp === "000000" ? "000001" : "000000";
  assert.equal((await api("POST", "/api/auth/kyc/otp", { kyc_id: k.kyc_id, otp: wrong })).status, 403);
  assert.equal((await api("GET", "/api/session")).status, 401);
  assert.equal((await api("GET", "/..%2fpackage.json")).status, 404);
});

test("memilih, re-vote, penolakan suara curang, penghitungan, audit", async () => {
  const [rina, dimas, , agus] = CITIZENS;
  const t = await login(rina);

  // PIN
  assert.equal((await api("POST", "/api/auth/pin", { pin: "123456" }, t)).status, 400);
  await ok("POST", "/api/auth/pin", { pin: "482915" }, t);
  assert.equal((await api("POST", "/api/auth/pin-login", { nik: rina.nik, pin: "111222" })).status, 403);
  const t2 = (await ok("POST", "/api/auth/pin-login", { nik: rina.nik, pin: "482915" })).token;

  const e1 = await envelope(t, "kandidat_01");
  assert.equal((await send(e1)).data.revote, false);
  assert.equal((await send(e1)).status, 403, "amplop tidak bisa diputar ulang");

  // Ciphertext diubah (0 -> lebih besar) dengan hash dihitung ulang: ZKP harus gagal
  const cheat = await envelope(t, "kandidat_01", async (i) => {
    const c = i.encrypted_ballot.kandidat_01;
    c.ciphertext_c2 = X.hex((BigInt(c.ciphertext_c2) * X.powmod(X.G, 99n)) % X.P);
    i.tracking_hash = await X.ballotHash(i);
  });
  assert.equal((await send(cheat)).status, 422);
  const forged = await envelope(t, "kandidat_01");
  forged.amplop_luar.timestamp = "2020-01-01T00:00:00Z";
  assert.equal((await send(forged)).status, 403);

  const re = await send(await envelope(t2, "kandidat_02"));
  assert.equal(re.data.revote, true);
  assert.equal((await ok("GET", "/api/session", null, t)).receipt.tracking_hash, re.data.tracking_hash);
  assert.equal((await send(await envelope(await login(dimas), "kandidat_02"))).status, 200);
  const ta = await login(agus);
  assert.equal((await send(await envelope(ta, "kandidat_01"))).status, 200);

  // Panitia
  assert.deepEqual(Object.keys(await ok("GET", "/api/hasil")).sort(), ["closes_at", "election_id", "name", "now", "state"], "tidak ada angka sementara");
  assert.equal((await api("POST", "/api/panitia/close", {})).status, 401);
  const p = (await ok("POST", "/api/panitia/login", { password: "panitia-demo" })).token;
  const all = [[1, "satu"], [3, "tiga"], [5, "lima"]].map(([id, s]) => ({ id, passphrase: "amanat-" + s }));
  assert.equal((await api("POST", "/api/panitia/tally", { trustees: all }, p)).status, 409);
  const late = await envelope(ta, "kandidat_02");
  await ok("POST", "/api/panitia/close", {}, p);
  assert.equal((await send(late)).status, 403);
  assert.equal((await api("POST", "/api/panitia/tally", { trustees: all.slice(0, 2) }, p)).status, 403);
  await ok("POST", "/api/panitia/tally", { trustees: all }, p);

  const board = await ok("GET", "/api/board"), bundle = await ok("GET", "/api/audit");
  assert.deepEqual(bundle.contests.map((c) => c.totals), [
    { kandidat_01: 0, kandidat_02: 2, kandidat_03: 0 }, { kandidat_01: 1, kandidat_02: 0 }]);
  const h = await ok("GET", "/api/hasil");
  assert.deepEqual([h.suara, h.dpt, h.digantikan, h.contests[0].suara, h.contests[0].dpt], [3, 5, 1, 2, 3]);
  assert.deepEqual(h.pemegang_kunci, ["Admin Sistem", "Auditor Independen", "Saksi Masyarakat"]);
  assert.equal(bundle.ballots.length, 3);
  assert.equal(await X.auditElection(board, bundle), true);
  assert.ok(!JSON.stringify([board, bundle]).includes(rina.nik));

  // Amplop luar terbuang: kode tidak lagi tertaut ke pemilih
  const s = await ok("GET", "/api/session", null, t);
  assert.deepEqual([s.receipt.voted, s.receipt.tracking_hash], [true, null]);

  // Pemilu baru: kandidat dari panitia, satu daftar untuk semua dapil
  const lama = h.election_id;
  const kandidat = ["Arum Uji", "Bayu Uji", "Citra Uji"].map((nama) => ({ nama, partai: "Partai Uji" }));
  const sah = { nama: "Pemilu Ulang Uji", tutup: new Date(Date.now() + 864e5).toISOString(), kandidat };
  const mulai = (x, tok = p) => api("POST", "/api/panitia/pemilu", { ...sah, ...x }, tok);
  assert.equal((await mulai({}, t)).status, 401, "pemilih tidak bisa memulai pemilu");
  for (const x of [{ kandidat: kandidat.slice(0, 1) }, { kandidat: [kandidat[0], kandidat[0]] }, { tutup: "2020-01-01" }, { nama: "x" },
    { kandidat: [{ ...kandidat[0], foto: "https://contoh.id/a.jpg" }, kandidat[1]] },
    { kandidat: [{ ...kandidat[0], foto: "data:image/jpeg;base64," + Buffer.from("<svg>").toString("base64") }, kandidat[1]] }])
    assert.equal((await mulai(x)).status, 400, JSON.stringify(x));
  assert.equal((await mulai({})).status, 200);
  const s2 = await ok("GET", "/api/session", null, t);
  assert.deepEqual([s2.election.name, s2.election.state, s2.receipt.voted, s2.profile.dapil_name], ["Pemilu Ulang Uji", "dibuka", false, "Dapil 04"]);
  for (const [tok, k] of [[t, "kandidat_03"], [ta, "kandidat_03"]]) assert.equal((await send(await envelope(tok, k))).status, 200);
  const basi = await envelope(t, "kandidat_01");
  assert.equal((await mulai({ nama: "Pemilu Ketiga" })).status, 409, "perlu persetujuan mengganti");
  await ok("POST", "/api/panitia/close", {}, p);
  await ok("POST", "/api/panitia/tally", { trustees: all }, p);
  const h2 = await ok("GET", "/api/hasil");
  assert.deepEqual([h2.contests.length, h2.contests[0].totals, h2.dpt], [1, { kandidat_01: 0, kandidat_02: 0, kandidat_03: 2 }, 5]);
  assert.equal(await X.auditElection(await ok("GET", "/api/board"), await ok("GET", "/api/audit")), true);

  // Mengganti pemilu yang belum dihitung; suara dari pemilu lama ditolak
  await ok("POST", "/api/panitia/pemilu", { ...sah, nama: "Pemilu Ketiga" }, p);
  const tolak = await send(basi);
  assert.deepEqual([tolak.status, tolak.data.code], [409, "berganti"]);
  await ok("POST", "/api/panitia/pemilu", { ...sah, nama: "Pemilu Keempat", ganti: true }, p);
  assert.deepEqual((await ok("GET", "/api/pemilu")).map((x) => [x.state, x.aktif]), [["dibuka", true], ["ditutup", false], ["dihitung", false], ["dihitung", false]]);
  // Pemilu pertama tetap utuh dan bisa diaudit
  assert.deepEqual(await ok("GET", `/api/board?id=${lama}`), board);
  assert.equal((await ok("GET", `/api/hasil?id=${lama}`)).audit_hash, h.audit_hash);
  assert.equal(await X.auditElection(board, await ok("GET", `/api/audit?id=${lama}`)), true);
  assert.equal((await api("GET", "/api/board?id=..%2F..")).status, 404);

  // Audit mendeteksi hasil & papan yang dimanipulasi
  const bad = structuredClone(bundle);
  bad.contests[0].totals.kandidat_01 = 1;
  assert.equal(await X.auditElection(board, bad), false);
  const badBoard = structuredClone(board);
  badBoard[1].data.tracking_hash = "0".repeat(64);
  assert.equal(await X.verifyBoard(badBoard), false);
});
process.on("exit", () => { try { rmSync(dir, { recursive: true, force: true }); } catch {} });
