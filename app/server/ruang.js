// Ruang data per pemilu. Setiap pemilu punya folder sendiri (papan, amplop, hasil, pecahan kunci), sehingga
// memulai pemilu baru tidak pernah mengubah atau menghapus data pemilu sebelumnya.
// Folder "" adalah pemilu pertama, yang datanya berada langsung di folder data.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA, openDb } from "./util.js";

const FILE = join(DATA, "daftar-pemilu.json");
let daftar = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : [""];

/** Semua ruang, dari yang terlama. Yang terakhir adalah pemilu aktif. */
export const semuaRuang = () => [...daftar];
export const aktif = () => daftar.at(-1);
export const folder = (ruang = aktif()) => (ruang ? join(DATA, "pemilu", ruang) : DATA);

/** Jadikan ruang ini aktif. Ditulis ke berkas sementara dulu agar daftar tidak pernah setengah jadi. */
export function aktifkan(ruang) {
  const baru = [...daftar, ruang];
  writeFileSync(FILE + ".baru", JSON.stringify(baru));
  renameSync(FILE + ".baru", FILE);
  daftar = baru;
}

/** Database yang isinya terpisah per pemilu: panggil hasilnya untuk mendapat koneksi. */
export function dbPemilu(name, schema) {
  const terbuka = new Map();
  return (ruang = aktif()) => {
    if (!terbuka.has(ruang)) terbuka.set(ruang, openDb(name, schema, folder(ruang)));
    return terbuka.get(ruang);
  };
}
