import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";

const dir = mkdtempSync(join(tmpdir(), "suara-petisi-"));
Object.assign(process.env, { DATA_DIR: join(dir, "data"), PORT: "0", RAHASIA: join(dir, "tidak-ada.json") });
const { server } = await import("../server/index.js");
const { CITIZENS } = await import("../server/seed.js");
if (!server.listening) await once(server, "listening");
after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;
const api = async (method, path, body, token) => {
  const r = await fetch(base + path, { method, body: body && JSON.stringify(body), headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: r.status, data: await r.json() };
};
const ok = async (...a) => { const r = await api(...a); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
async function login(c) {
  const k = await ok("POST", "/api/auth/kyc/start", { nik: c.nik, kk: c.kk, contact: "081200001111" });
  await ok("POST", "/api/auth/kyc/otp", { kyc_id: k.kyc_id, otp: k.demo_otp });
  await ok("POST", "/api/auth/kyc/ktp", { kyc_id: k.kyc_id });
  return (await ok("POST", "/api/auth/kyc/liveness", { kyc_id: k.kyc_id })).token;
}
const isi = "Trotoar di sekitar sekolah rusak dan membahayakan anak-anak yang berjalan kaki setiap hari.";
const sah = { judul: "Perbaiki trotoar depan sekolah", tujuan: "Dinas Pekerjaan Umum", isi };
const pdf = Buffer.from("%PDF-1.4\nuji").toString("base64");

test("alur petisi: buat, dukung, putuskan, tampil 30 hari", async () => {
  const [rina, dimas] = [await login(CITIZENS[0]), await login(CITIZENS[1])];
  const admin = (await ok("POST", "/api/panitia/login", { password: "panitia-demo" })).token;
  assert.equal((await api("POST", "/api/petisi", sah)).status, 401);
  assert.equal((await api("GET", "/api/petisi")).status, 401);
  assert.equal((await api("POST", "/api/petisi", { ...sah, judul: "pendek" }, rina)).status, 400);

  const { id } = await ok("POST", "/api/petisi", { ...sah, lampiran: { nama: "../../bukti<x>.html", data: pdf } }, rina);
  const lihat = (tok) => ok("GET", "/api/petisi", null, tok);
  const putus = (b, tok = admin) => api("POST", "/api/panitia/petisi/putuskan", b, tok);
  let d = await lihat(dimas);
  assert.deepEqual([d.berjalan.length, d.selesai.length], [1, 0], "langsung terlihat");
  assert.deepEqual([d.berjalan[0].dukungan, d.berjalan[0].didukung, d.berjalan[0].lampiran.nama], [1, false, "buktix.pdf"]);
  assert.ok(!JSON.stringify(d).includes(CITIZENS[0].nik));
  assert.equal((await api("POST", "/api/petisi/batal", { id }, dimas)).status, 404);

  // Dukungan hanya sebelum keputusan
  for (const n of [2, 2]) assert.equal((await ok("POST", "/api/petisi/dukung", { id, dukung: true }, dimas)).dukungan, n, "tidak dobel");
  assert.equal((await ok("POST", "/api/petisi/dukung", { id, dukung: false }, dimas)).dukungan, 1);
  assert.equal((await api("POST", "/api/petisi/dukung", { id, dukung: false }, rina)).status, 409);
  const b = await fetch(`${base}/berkas/${id}`);
  assert.equal(b.headers.get("content-type"), "application/pdf");
  assert.match(b.headers.get("content-disposition"), /^attachment/);

  // Hanya panitia yang memutuskan, dan keputusan menutup petisi
  assert.equal((await putus({ id, setuju: true }, rina)).status, 401);
  assert.equal((await putus({ id, setuju: false })).status, 400);
  assert.equal((await ok("GET", "/api/panitia/status", null, admin)).petisi_menunggu, 1);
  assert.equal((await putus({ id, setuju: true })).status, 200);
  assert.equal((await putus({ id, setuju: false, alasan: "Berubah pikiran" })).status, 409);
  assert.equal((await api("POST", "/api/petisi/dukung", { id, dukung: true }, dimas)).status, 409);
  const { id: id2 } = await ok("POST", "/api/petisi", sah, rina);
  assert.equal((await putus({ id: id2, setuju: false, alasan: "Melanggar aturan" })).status, 200);
  d = await lihat(dimas);
  assert.deepEqual([d.berjalan.length, d.selesai.map((x) => [x.status, x.alasan])], [0, [["ditolak", "Melanggar aturan"], ["disetujui", null]]]);
  assert.equal(Date.parse(d.selesai[0].tampil_sampai) - Date.parse(d.selesai[0].diputuskan), 30 * 864e5);

  // Sembunyikan
  const sembunyi = (v, tok = admin) => api("POST", "/api/panitia/petisi/sembunyikan", { id: id2, sembunyi: v }, tok);
  assert.equal((await sembunyi(true, rina)).status, 401);
  await sembunyi(true);
  assert.equal((await lihat(dimas)).selesai.length, 1);
  await sembunyi(false);
  assert.equal((await lihat(dimas)).selesai.length, 2);

  // Masa tampil: hari ke-29 masih ada, hari ke-31 hanya untuk pembuat
  const db = new DatabaseSync(join(dir, "data", "petisi.db"));
  const mundur = (hari) => db.prepare("UPDATE petisi SET diputuskan=? WHERE id=?").run(new Date(Date.now() - hari * 864e5).toISOString(), id);
  mundur(29);
  assert.equal((await lihat(dimas)).selesai.length, 2);
  mundur(31);
  db.close();
  assert.equal((await lihat(dimas)).selesai.length, 1);
  assert.equal((await lihat(rina)).milik_saya.length, 2);
  assert.equal((await api("GET", `/api/petisi/lampiran?id=${id}`, null, dimas)).status, 404);
  assert.equal((await fetch(`${base}/berkas/${id}`)).status, 404);
});

test("lampiran palsu, terlalu besar, dan petisi berlebihan ditolak", async () => {
  const t = await login(CITIZENS[2]);
  const kirim = (data) => api("POST", "/api/petisi", { ...sah, lampiran: { nama: "a.png", data } }, t);
  assert.equal((await kirim(Buffer.from("<script>alert(1)</script>").toString("base64"))).status, 400);
  assert.equal((await kirim(Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(2.1e6)]).toString("base64"))).status, 413);
  const ids = [];
  for (let i = 0; i < 3; i++) ids.push((await ok("POST", "/api/petisi", sah, t)).id);
  assert.equal((await api("POST", "/api/petisi", sah, t)).status, 409);
  await ok("POST", "/api/petisi/batal", { id: ids[0] }, t);
  await ok("POST", "/api/petisi", sah, t);
});
