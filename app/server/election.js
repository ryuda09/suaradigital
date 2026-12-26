// Persiapan pemilu: key ceremony (3 dari 5), pemilu baru, dan status buka/tutup.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { join } from "node:path";
import { fail } from "./util.js";
import { aktif, aktifkan, folder, semuaRuang } from "./ruang.js";
import { generateThresholdKey } from "../shared/crypto.js";
import { ELECTION, TRUSTEES } from "./seed.js";
import * as board from "./board.js";

// simulasi media penyimpanan milik masing-masing pemegang amanat
const file = (id, ruang) => join(folder(ruang), "trustees", `pecahan-${id}.json`);

function seal(text, passphrase) {
  const salt = randomBytes(16), iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", scryptSync(passphrase, salt, 32), iv);
  const data = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return Object.fromEntries(Object.entries({ salt, iv, data, tag: c.getAuthTag() }).map(([k, v]) => [k, v.toString("hex")]));
}

/** Buka pecahan kunci dengan frasa sandi; null bila sandi salah. */
export function openShare(id, passphrase) {
  if (!existsSync(file(id))) return null;
  const box = Object.fromEntries(Object.entries(JSON.parse(readFileSync(file(id)))).map(([k, v]) => [k, Buffer.from(v, "hex")]));
  try {
    const d = createDecipheriv("aes-256-gcm", scryptSync(passphrase, box.salt, 32), box.iv);
    d.setAuthTag(box.tag);
    return JSON.parse(Buffer.concat([d.update(box.data), d.final()]).toString("utf8"));
  } catch {
    return null;
  }
}

/** Key ceremony lalu entri pertama papan. Kunci dan pecahannya baru untuk setiap pemilu. */
function bukaPemilu({ election_id, name, closes_at, contests }, ruang) {
  const { publicKey, shares } = generateThresholdKey(ELECTION.threshold, TRUSTEES.length);
  mkdirSync(join(folder(ruang), "trustees"), { recursive: true });
  for (const s of shares)
    writeFileSync(file(s.id, ruang), JSON.stringify(seal(JSON.stringify({ id: s.id, share: s.share }), TRUSTEES[s.id - 1].passphrase)));
  board.append("pembukaan", {
    election_id, name,
    opens_at: new Date().toISOString(),
    closes_at,
    public_key: publicKey,
    threshold: ELECTION.threshold,
    trustees: TRUSTEES.map(({ id, name }) => ({ id, name, verification_key: shares[id - 1].verification_key })),
    contests,
  }, ruang);
}

if (!board.first("pembukaan"))
  bukaPemilu({ ...ELECTION, closes_at: new Date(Date.now() + ELECTION.duration_days * 864e5).toISOString() }, aktif());

/** Pemilu aktif. Berganti saat panitia memulai pemilu baru. */
export let election = board.first("pembukaan").data;

export const isClosed = (ruang) =>
  !!board.first("penutupan", ruang) || Date.now() >= Date.parse(board.first("pembukaan", ruang).data.closes_at);
export const state = (ruang) => (board.first("hasil", ruang) ? "dihitung" : isClosed(ruang) ? "ditutup" : "dibuka");

export const SEMUA = "SEMUA"; // satu daftar kandidat untuk semua pemilih
export const contest = (dapil) => election.contests.find((c) => c.dapil_id === dapil) ?? election.contests.find((c) => c.dapil_id === SEMUA);
export const namaDapil = (dapil) => ELECTION.contests.find((c) => c.dapil_id === dapil)?.name ?? dapil;

const MAKS_KANDIDAT = 10, MAKS_FOTO = 60 * 1024;
function teks(v, label, min, maks) {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  if (s.length < min || s.length > maks) fail(400, `${label} harus ${min} sampai ${maks} karakter.`);
  return s;
}
/** Foto ikut tersimpan di papan pengumuman, jadi harus kecil dan benar-benar JPEG. */
function periksaFoto(v, label) {
  if (v == null || v === "") return null;
  if (/^\/assets\/img\/kandidat-[1-3]\.jpg$/.test(v)) return v; // foto contoh bawaan
  const b64 = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(v)?.[1];
  const data = Buffer.from(b64 ?? "", "base64");
  if (data.length > MAKS_FOTO) fail(413, `Foto ${label} terlalu besar.`);
  if (!data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) fail(400, `Foto ${label} tidak valid.`);
  return v;
}

/** Mulai pemilu baru. Pemilu yang belum dihitung hanya diganti bila panitia menyetujuinya dengan jelas. */
export function mulaiPemilu({ nama, tutup, kandidat, ganti }) {
  const name = teks(nama, "Nama pemilu", 5, 80);
  const closes = Date.parse(tutup);
  if (!(closes >= Date.now() + 60_000)) fail(400, "Waktu penutupan harus di masa depan.");
  if (closes > Date.now() + 366 * 864e5) fail(400, "Waktu penutupan paling lama satu tahun dari sekarang.");
  if (!Array.isArray(kandidat) || kandidat.length < 2 || kandidat.length > MAKS_KANDIDAT) fail(400, `Isi 2 sampai ${MAKS_KANDIDAT} kandidat.`);
  const candidates = kandidat.map((k, i) => {
    const number = String(i + 1).padStart(2, "0");
    return {
      id: `kandidat_${number}`, number, name: teks(k?.nama, `Nama kandidat ${number}`, 3, 60),
      party: teks(k?.partai, `Partai kandidat ${number}`, 2, 60), photo: periksaFoto(k?.foto, `kandidat ${number}`),
    };
  });
  if (new Set(candidates.map((c) => c.name.toLowerCase())).size !== candidates.length) fail(400, "Nama kandidat tidak boleh sama.");
  if (state() !== "dihitung" && ganti !== true) fail(409, "Pemilu yang sekarang belum dihitung. Setujui penggantiannya terlebih dahulu.");

  const ruang = `PEMILU-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}-${randomBytes(4).toString("hex")}`;
  bukaPemilu({ election_id: ruang, name, closes_at: new Date(closes).toISOString(), contests: [{ dapil_id: SEMUA, name: "Semua pemilih", candidates }] }, ruang);
  if (!board.first("penutupan")) board.append("penutupan", { surat_suara_tercatat: board.count("surat_suara"), diganti_oleh: ruang });
  aktifkan(ruang);
  election = board.first("pembukaan").data;
  return { election_id: ruang };
}

/** Daftar semua pemilu untuk umum, dari yang terbaru. */
export const daftarPemilu = () => semuaRuang().reverse().map((ruang) => {
  const { election_id, name, opens_at } = board.first("pembukaan", ruang).data;
  return { election_id, name, opens_at, state: state(ruang), aktif: ruang === aktif() };
});
/** Ruang milik sebuah pemilu; tanpa id berarti pemilu aktif. */
export function ruangDari(id) {
  if (!id) return aktif();
  return semuaRuang().find((r) => board.first("pembukaan", r).data.election_id === id) ?? fail(404, "Pemilu tidak ditemukan.");
}
