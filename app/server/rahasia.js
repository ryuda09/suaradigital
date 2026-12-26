// Rahasia untuk mode online: rahasia.json (tidak ikut git). Tanpa berkas ini, dipakai nilai demo
// dan server hanya melayani komputer ini.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./util.js";

export const FILE = process.env.RAHASIA || join(ROOT, "rahasia.json");
export const rahasia = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : null;
