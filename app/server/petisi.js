// Layanan Petisi (DB sendiri). Petisi terbuka untuk dukungan sampai panitia memutuskan. Keputusan bersifat final:
// petisi ditutup, lalu tetap ditampilkan 30 hari beserta keterangannya.
// Pengenal pemilihnya diturunkan terpisah dari voter_ref, sehingga
// petisi.db tidak bisa dicocokkan langsung dengan amplop suara di ballots.db.
import { randomUUID } from "node:crypto";
import { openDb, transaction, sha, fail } from "./util.js";
import { profile } from "./auth.js";

const db = openDb("petisi.db", `
  CREATE TABLE IF NOT EXISTS petisi (
    id TEXT PRIMARY KEY, pembuat_ref TEXT NOT NULL, pembuat_nama TEXT NOT NULL, dapil TEXT NOT NULL,
    judul TEXT NOT NULL, tujuan TEXT NOT NULL, isi TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'menunggu' CHECK (status IN ('menunggu','disetujui','ditolak')),
    alasan TEXT, dibuat TEXT NOT NULL, diputuskan TEXT
  );
  CREATE TABLE IF NOT EXISTS lampiran (
    petisi_id TEXT PRIMARY KEY REFERENCES petisi(id) ON DELETE CASCADE, nama TEXT NOT NULL, tipe TEXT NOT NULL, data BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS dukungan (
    petisi_id TEXT NOT NULL REFERENCES petisi(id) ON DELETE CASCADE, pendukung_ref TEXT NOT NULL,
    PRIMARY KEY (petisi_id, pendukung_ref)
  );
`);

if (!db.prepare("SELECT 1 FROM pragma_table_info('petisi') WHERE name='disembunyikan'").get())
  db.exec("ALTER TABLE petisi ADD COLUMN disembunyikan INTEGER NOT NULL DEFAULT 0");

const TAMPIL_MS = 30 * 864e5;
const tampilSampai = (p) => (p.diputuskan ? new Date(Date.parse(p.diputuskan) + TAMPIL_MS).toISOString() : null);
const terlihat = (p) => !p.disembunyikan && (p.status === "menunggu" || Date.now() < Date.parse(tampilSampai(p)));

const MAKS_BERKAS = 2 * 1024 * 1024;
const MAKS_MENUNGGU = 3;
const ref = (s) => sha("petisi|" + s.voter_ref);

const SELECT = `SELECT p.*, l.nama lampiran_nama, l.tipe lampiran_tipe,
  (SELECT COUNT(*) FROM dukungan d WHERE d.petisi_id = p.id) dukungan,
  EXISTS (SELECT 1 FROM dukungan d WHERE d.petisi_id = p.id AND d.pendukung_ref = ?) didukung
  FROM petisi p LEFT JOIN lampiran l ON l.petisi_id = p.id`;
const keluar = (r, saya) => ({
  id: r.id, judul: r.judul, tujuan: r.tujuan, isi: r.isi, pembuat: r.pembuat_nama, dapil: r.dapil,
  status: r.status, alasan: r.alasan, dibuat: r.dibuat, diputuskan: r.diputuskan, tampil_sampai: tampilSampai(r), terlihat: terlihat(r), disembunyikan: !!r.disembunyikan, dukungan: r.dukungan,
  lampiran: r.lampiran_nama ? { nama: r.lampiran_nama, tipe: r.lampiran_tipe } : null,
  ...(saya && { didukung: !!r.didukung, milik_saya: r.pembuat_ref === saya }),
});

function teks(v, label, min, maks) {
  const s = String(v ?? "").replace(/\r\n/g, "\n").trim();
  if (s.length < min || s.length > maks) fail(400, `${label} harus ${min} sampai ${maks} karakter.`);
  return s;
}

/** Jenis berkas ditentukan dari isinya, bukan dari nama atau pengakuan pengirim. */
function periksaLampiran(l) {
  if (!l) return null;
  if (typeof l.data !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(l.data)) fail(400, "Lampiran tidak valid.");
  const data = Buffer.from(l.data, "base64");
  if (data.length > MAKS_BERKAS) fail(413, "Lampiran maksimal 2 MB.");
  const awal = data.subarray(0, 8).toString("latin1");
  const tipe = awal.startsWith("\xff\xd8\xff") ? "image/jpeg" : awal === "\x89PNG\r\n\x1a\n" ? "image/png" : awal.startsWith("%PDF-") ? "application/pdf" : null;
  if (!tipe) fail(400, "Lampiran harus berupa JPG, PNG, atau PDF.");
  const dasar = String(l.nama ?? "").replace(/\.[^.]*$/, "").replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 60) || "lampiran";
  return { nama: `${dasar}.${{ "image/jpeg": "jpg", "image/png": "png", "application/pdf": "pdf" }[tipe]}`, tipe, data };
}

export function buat(s, b) {
  const judul = teks(b.judul, "Judul", 10, 100), tujuan = teks(b.tujuan, "Tujuan petisi", 3, 100), isi = teks(b.isi, "Isi petisi", 50, 3000);
  const l = periksaLampiran(b.lampiran), saya = ref(s), id = randomUUID();
  if (db.prepare("SELECT COUNT(*) n FROM petisi WHERE pembuat_ref=? AND status='menunggu'").get(saya).n >= MAKS_MENUNGGU)
    fail(409, `Anda sudah punya ${MAKS_MENUNGGU} petisi yang menunggu persetujuan.`);
  const { nama, dapil_id } = profile(s);
  transaction(db, () => {
    db.prepare("INSERT INTO petisi (id,pembuat_ref,pembuat_nama,dapil,judul,tujuan,isi,dibuat) VALUES (?,?,?,?,?,?,?,?)")
      .run(id, saya, nama, dapil_id, judul, tujuan, isi, new Date().toISOString());
    if (l) db.prepare("INSERT INTO lampiran VALUES (?,?,?,?)").run(id, l.nama, l.tipe, l.data);
    db.prepare("INSERT INTO dukungan VALUES (?,?)").run(id, saya); // pembuat otomatis mendukung
  });
  return { id };
}

export function daftar(s) {
  const saya = ref(s);
  const f = (r) => keluar(r, saya);
  return {
    berjalan: db.prepare(`${SELECT} WHERE p.status='menunggu' ORDER BY dukungan DESC, p.dibuat DESC`).all(saya).filter(terlihat).map(f),
    selesai: db.prepare(`${SELECT} WHERE p.status<>'menunggu' ORDER BY p.diputuskan DESC`).all(saya).filter(terlihat).map(f),
    milik_saya: db.prepare(`${SELECT} WHERE p.pembuat_ref=? ORDER BY p.dibuat DESC`).all(saya, saya).map(f),
  };
}

const ambil = (id) => db.prepare("SELECT * FROM petisi WHERE id=?").get(String(id ?? "")) ?? fail(404, "Petisi tidak ditemukan.");

export function dukung(s, { id, dukung: ya }) {
  const p = ambil(id), saya = ref(s);
  if (p.status !== "menunggu") fail(409, "Petisi ini sudah ditutup.");
  if (p.pembuat_ref === saya) fail(409, "Anda pembuat petisi ini, jadi dukungan Anda sudah terhitung.");
  if (ya) db.prepare("INSERT OR IGNORE INTO dukungan VALUES (?,?)").run(p.id, saya);
  else db.prepare("DELETE FROM dukungan WHERE petisi_id=? AND pendukung_ref=?").run(p.id, saya);
  return { didukung: !!ya, dukungan: db.prepare("SELECT COUNT(*) n FROM dukungan WHERE petisi_id=?").get(p.id).n };
}

export function batalkan(s, { id }) {
  const p = ambil(id);
  if (p.pembuat_ref !== ref(s)) fail(404, "Petisi tidak ditemukan.");
  if (p.status !== "menunggu") fail(409, "Hanya petisi yang masih menunggu yang bisa dibatalkan.");
  db.prepare("DELETE FROM petisi WHERE id=?").run(p.id);
  return { ok: true };
}

const berkas = (id) => db.prepare("SELECT * FROM lampiran WHERE petisi_id=?").get(id) ?? fail(404, "Lampiran tidak ditemukan.");
const base64 = (l) => ({ nama: l.nama, tipe: l.tipe, data: Buffer.from(l.data).toString("base64") });

export function lampiran(s, id) {
  const p = ambil(id);
  if (!terlihat(p) && p.pembuat_ref !== ref(s)) fail(404, "Petisi tidak ditemukan.");
  return base64(berkas(p.id));
}
/** Unduhan langsung, hanya selama petisinya ditampilkan. */
export function berkasPublik(id) {
  if (!terlihat(ambil(id))) fail(404, "Lampiran tidak ditemukan.");
  return berkas(id);
}

// ---------- Panitia ----------
export const semua = () =>
  db.prepare(`${SELECT} ORDER BY p.status='menunggu' DESC, p.dibuat DESC`).all("").map((r) => keluar(r));
export const menunggu = () => db.prepare("SELECT COUNT(*) n FROM petisi WHERE status='menunggu'").get().n;
export const lampiranPanitia = (id) => base64(berkas(ambil(id).id));
export function putuskan({ id, setuju, alasan }) {
  const p = ambil(id);
  const status = setuju === true ? "disetujui" : setuju === false ? "ditolak" : fail(400, "Keputusan tidak valid.");
  if (p.status !== "menunggu") fail(409, `Petisi ini sudah ${p.status} dan ditutup.`);
  db.prepare("UPDATE petisi SET status=?, alasan=?, diputuskan=? WHERE id=?")
    .run(status, setuju ? null : teks(alasan, "Alasan penolakan", 5, 300), new Date().toISOString(), p.id);
  return { ok: true };
}
/** Untuk isi yang tidak pantas: petisi yang sudah ditutup bisa hilang dari daftar sebelum 30 hari. */
export function sembunyikan({ id, sembunyi }) {
  const p = ambil(id);
  if (p.status === "menunggu") fail(409, "Putuskan petisinya terlebih dahulu.");
  db.prepare("UPDATE petisi SET disembunyikan=? WHERE id=?").run(sembunyi ? 1 : 0, p.id);
  return { ok: true };
}
