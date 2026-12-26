// Hapus semua data prototipe (pemilih, suara, papan, kunci). Data contoh dibuat ulang saat start.
import { rmSync } from "node:fs";
import { DATA } from "./util.js";
rmSync(DATA, { recursive: true, force: true });
console.log("Data dihapus:", DATA);
