// Auth & e-KYC Service (DB 1). Tidak pernah menerima surat suara.
import { randomInt, randomUUID, webcrypto } from "node:crypto";
import { openDb, transaction, token, sha, hashSecret, checkSecret, limiter, fail } from "./util.js";
import { CITIZENS } from "./seed.js";
import { canonical } from "../shared/crypto.js";

const db = openDb("auth.db", `
  CREATE TABLE IF NOT EXISTS dukcapil (nik TEXT PRIMARY KEY, kk TEXT NOT NULL, nama TEXT NOT NULL, tgl_lahir TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS voters (           -- DPT
    nik TEXT PRIMARY KEY REFERENCES dukcapil(nik),
    voter_ref TEXT NOT NULL UNIQUE,             -- pengenal acak; hanya ini yang dilihat Collector
    dapil_id TEXT NOT NULL,
    contact TEXT, verified_at INTEGER,
    pin_hash TEXT, pin_fails INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS kyc (
    id TEXT PRIMARY KEY, nik TEXT NOT NULL REFERENCES voters(nik), contact TEXT NOT NULL,
    step TEXT NOT NULL,                         -- otp -> ktp -> liveness
    otp_hash TEXT, otp_expires INTEGER, otp_sent INTEGER, otp_fails INTEGER NOT NULL DEFAULT 0,
    expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, nik TEXT NOT NULL REFERENCES voters(nik), expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS signing_keys (
    id TEXT PRIMARY KEY, token_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE, jwk TEXT NOT NULL
  );
`);

if (!db.prepare("SELECT 1 FROM dukcapil").get()) {
  transaction(db, () => {
    for (const c of CITIZENS) {
      db.prepare("INSERT INTO dukcapil VALUES (?,?,?,?)").run(c.nik, c.kk, c.nama, c.tgl_lahir);
      if (c.dapil) db.prepare("INSERT INTO voters (nik, voter_ref, dapil_id) VALUES (?,?,?)").run(c.nik, randomUUID(), c.dapil);
    }
  });
}

const MIN = 60_000;
const OTP_TTL = 5 * MIN, OTP_COOLDOWN = 30_000, KYC_TTL = 20 * MIN, SESSION_TTL = 60 * MIN;
const kycLimit = limiter(8, 15 * MIN);
const otpLimit = limiter(6, 15 * MIN);
const digits = (v) => String(v ?? "").replace(/\D/g, "");
const maskNik = (nik) => nik.slice(0, 4) + "•".repeat(8) + nik.slice(-4);
const maskContact = (c) =>
  c.includes("@") ? c.replace(/^(.).*(@.*)$/, "$1•••$2") : c.slice(0, 4) + "•".repeat(c.length - 7) + c.slice(-3);

function parseContact(v) {
  const s = String(v ?? "").trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 100) return s.toLowerCase();
  const d = digits(s).replace(/^62/, "0");
  if (/^08\d{8,11}$/.test(d)) return d;
  fail(400, "Masukkan nomor HP (08…) atau alamat email yang valid.");
}

function sendOtp(id, nik) {
  otpLimit.check(nik);
  otpLimit.hit(nik);
  const otp = String(randomInt(0, 1e6)).padStart(6, "0");
  const now = Date.now();
  db.prepare("UPDATE kyc SET otp_hash=?, otp_expires=?, otp_sent=?, otp_fails=0 WHERE id=?").run(sha(id + otp), now + OTP_TTL, now, id);
  // PROTOTIPE: tidak ada gateway SMS/email, jadi kode dikembalikan ke layar.
  return { demo_otp: otp, resend_after: OTP_COOLDOWN / 1000 };
}

export function kycStart({ nik, kk, tgl_lahir, contact }) {
  nik = digits(nik);
  if (nik.length !== 16) fail(400, "NIK harus 16 digit.");
  if (!kk && !tgl_lahir) fail(400, "Isi Nomor KK atau tanggal lahir.");
  if (kk && digits(kk).length !== 16) fail(400, "Nomor KK harus 16 digit.");
  contact = parseContact(contact);
  kycLimit.check(nik);
  const c = db.prepare("SELECT * FROM dukcapil WHERE nik=?").get(nik);
  if (!c || (kk ? c.kk !== digits(kk) : c.tgl_lahir !== tgl_lahir)) {
    kycLimit.hit(nik);
    fail(403, "Data tidak cocok dengan catatan Dukcapil. Periksa kembali isian Anda.");
  }
  if (!db.prepare("SELECT 1 FROM voters WHERE nik=?").get(nik))
    fail(403, "Identitas cocok, tetapi Anda tidak terdaftar di DPT pemilihan ini.");
  const id = token(), now = Date.now();
  db.prepare("DELETE FROM kyc WHERE nik=? OR expires<?").run(nik, now);
  db.prepare("INSERT INTO kyc (id,nik,contact,step,expires) VALUES (?,?,?,'otp',?)").run(id, nik, contact, now + KYC_TTL);
  return { kyc_id: id, contact: maskContact(contact), ...sendOtp(id, nik) };
}

function getKyc(id, step) {
  const k = db.prepare("SELECT * FROM kyc WHERE id=? AND expires>?").get(String(id ?? ""), Date.now());
  if (!k) fail(410, "Sesi verifikasi berakhir. Mulai lagi dari awal.");
  if (k.step !== step) fail(409, "Selesaikan langkah verifikasi secara berurutan.");
  return k;
}

export function kycResend({ kyc_id }) {
  const k = getKyc(kyc_id, "otp");
  if (Date.now() - k.otp_sent < OTP_COOLDOWN) fail(429, "Tunggu sebentar sebelum meminta kode baru.");
  return sendOtp(k.id, k.nik);
}

export function kycOtp({ kyc_id, otp }) {
  const k = getKyc(kyc_id, "otp");
  if (k.otp_fails >= 5) fail(429, "Terlalu banyak kode salah. Minta kode baru.");
  if (Date.now() > k.otp_expires) fail(410, "Kode sudah kedaluwarsa. Minta kode baru.");
  if (sha(k.id + digits(otp)) !== k.otp_hash) {
    db.prepare("UPDATE kyc SET otp_fails=otp_fails+1 WHERE id=?").run(k.id);
    fail(403, "Kode OTP salah.");
  }
  db.prepare("UPDATE kyc SET step='ktp', otp_hash=NULL WHERE id=?").run(k.id);
  return { ok: true };
}

/** SIMULASI OCR: gambar tidak dikirim; hasil "baca" diambil dari data Dukcapil simulasi. */
export function kycKtp({ kyc_id }) {
  const k = getKyc(kyc_id, "ktp");
  const c = db.prepare("SELECT * FROM dukcapil WHERE nik=?").get(k.nik);
  db.prepare("UPDATE kyc SET step='liveness' WHERE id=?").run(k.id);
  return { nik: maskNik(c.nik), nama: c.nama, tgl_lahir: c.tgl_lahir };
}

/** SIMULASI liveness: server mempercayai laporan klien. Lolos = sesi diterbitkan. */
export function kycLiveness({ kyc_id }) {
  const k = getKyc(kyc_id, "liveness");
  db.prepare("DELETE FROM kyc WHERE id=?").run(k.id);
  db.prepare("UPDATE voters SET contact=?, verified_at=?, pin_fails=0, locked_until=0 WHERE nik=?").run(k.contact, Date.now(), k.nik);
  return { token: newSession(k.nik), has_pin: !!db.prepare("SELECT pin_hash FROM voters WHERE nik=?").get(k.nik).pin_hash };
}

function newSession(nik) {
  const t = token();
  db.prepare("DELETE FROM sessions WHERE expires<?").run(Date.now());
  db.prepare("INSERT INTO sessions VALUES (?,?,?)").run(sha(t), nik, Date.now() + SESSION_TTL);
  return t;
}

export function pinLogin({ nik, pin }) {
  nik = digits(nik);
  const v = db.prepare("SELECT * FROM voters WHERE nik=?").get(nik);
  const bad = "NIK atau PIN salah, atau PIN belum dibuat.";
  if (!v?.pin_hash) fail(403, bad);
  if (v.locked_until > Date.now()) fail(429, "PIN dikunci sementara. Coba 15 menit lagi atau masuk lewat verifikasi identitas.");
  if (!checkSecret(String(pin ?? ""), v.pin_hash)) {
    const lock = v.pin_fails + 1 >= 5;
    db.prepare("UPDATE voters SET pin_fails=?, locked_until=? WHERE nik=?").run(lock ? 0 : v.pin_fails + 1, lock ? Date.now() + 15 * MIN : 0, nik);
    fail(403, bad);
  }
  db.prepare("UPDATE voters SET pin_fails=0 WHERE nik=?").run(nik);
  return { token: newSession(nik) };
}

/** Kembalikan pemilih dari token sesi, atau 401. */
export function requireSession(t) {
  const s = t && db.prepare("SELECT s.token_hash, v.* FROM sessions s JOIN voters v USING (nik) WHERE token_hash=? AND expires>?").get(sha(t), Date.now());
  if (!s) fail(401, "Sesi berakhir. Silakan masuk kembali.");
  return s;
}

export function setPin(s, { pin }) {
  if (!/^\d{6}$/.test(pin ?? "")) fail(400, "PIN harus 6 digit angka.");
  if (/^(\d)\1{5}$/.test(pin) || "01234567890".includes(pin) || "09876543210".includes(pin))
    fail(400, "PIN terlalu mudah ditebak.");
  db.prepare("UPDATE voters SET pin_hash=?, pin_fails=0, locked_until=0 WHERE nik=?").run(hashSecret(pin), s.nik);
  return { ok: true };
}

export function profile(s) {
  const { nama } = db.prepare("SELECT nama FROM dukcapil WHERE nik=?").get(s.nik);
  return { nik: maskNik(s.nik), nama, dapil_id: s.dapil_id, has_pin: !!s.pin_hash };
}

export const logout = (s) => (db.prepare("DELETE FROM sessions WHERE token_hash=?").run(s.token_hash), { ok: true });

/** Perangkat membuat pasangan kunci ECDSA; hanya kunci publiknya didaftarkan di sini. */
export async function registerSigningKey(s, { jwk }) {
  const { kty, crv, x, y } = jwk ?? {};
  const pub = { kty, crv, x, y };
  try {
    await webcrypto.subtle.importKey("jwk", pub, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  } catch {
    fail(400, "Kunci tanda tangan tidak valid.");
  }
  const id = randomUUID();
  db.prepare("DELETE FROM signing_keys WHERE token_hash=?").run(s.token_hash);
  db.prepare("INSERT INTO signing_keys VALUES (?,?,?)").run(id, s.token_hash, JSON.stringify(pub));
  return { key_id: id };
}

/** Dipanggil Collector: sahkan tanda tangan amplop luar. Kunci hanya berlaku sekali. */
export async function verifyEnvelope({ session_token, key_id, voter_signature, signed }) {
  const s = requireSession(session_token);
  const k = db.prepare("DELETE FROM signing_keys WHERE id=? AND token_hash=? RETURNING jwk").get(String(key_id ?? ""), s.token_hash);
  if (!k) fail(403, "Kunci tanda tangan tidak dikenal atau sudah dipakai.");
  const alg = { name: "ECDSA", namedCurve: "P-256" };
  const key = await webcrypto.subtle.importKey("jwk", JSON.parse(k.jwk), alg, false, ["verify"]);
  const ok = await webcrypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key,
    Buffer.from(String(voter_signature ?? ""), "hex"), Buffer.from(canonical(signed)));
  if (!ok) fail(403, "Tanda tangan amplop luar tidak sah.");
  return { voter_ref: s.voter_ref, dapil_id: s.dapil_id };
}

/** Jumlah pemilih terdaftar per dapil, untuk angka partisipasi. */
export const dptCounts = () =>
  Object.fromEntries(db.prepare("SELECT dapil_id, COUNT(*) n FROM voters GROUP BY dapil_id").all().map((r) => [r.dapil_id, r.n]));

/** Untuk panel demo di halaman masuk. */
export const demoCitizens = () => CITIZENS;
