// Buat kata sandi panitia, frasa pemegang kunci, dan kode undangan acak. Tidak menimpa yang sudah ada.
import { randomInt } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { DATA } from "./util.js";
import { FILE } from "./rahasia.js";

const ABJAD = "abcdefghjkmnpqrstuvwxyz23456789"; // tanpa huruf yang mirip angka
const acak = (kelompok) =>
  Array.from({ length: kelompok }, () => Array.from({ length: 4 }, () => ABJAD[randomInt(ABJAD.length)]).join("")).join("-");

if (existsSync(FILE)) {
  console.log("Rahasia sudah ada:", FILE);
} else if (existsSync(DATA)) {
  console.error("Masih ada data pemilu dengan kunci lama. Hentikan server, jalankan npm run reset, lalu ulangi.");
  process.exit(1);
} else {
  writeFileSync(FILE, JSON.stringify({
    kode_undangan: acak(3),
    kata_sandi_panitia: acak(4),
    frasa_pemegang_kunci: Object.fromEntries([1, 2, 3, 4, 5].map((i) => [i, acak(4)])),
  }, null, 2));
  console.log("Rahasia baru dibuat:", FILE);
}
