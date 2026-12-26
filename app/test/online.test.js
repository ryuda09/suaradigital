// Pembatasan akses saat server dibuka lewat tunnel.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import http from "node:http";

const dir = mkdtempSync(join(tmpdir(), "suara-online-"));
process.env.DATA_DIR = join(dir, "data");
process.env.PORT = "0";
process.env.RAHASIA = join(dir, "rahasia.json");
writeFileSync(process.env.RAHASIA, JSON.stringify({
  kode_undangan: "uji-undangan", kata_sandi_panitia: "sandi-uji",
  frasa_pemegang_kunci: { 1: "a1", 2: "a2", 3: "a3", 4: "a4", 5: "a5" },
}));
const { server } = await import("../server/index.js");
if (!server.listening) await once(server, "listening");
after(() => server.close());

const minta = (path, { method = "GET", headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: "127.0.0.1", port: server.address().port, path, method, headers }, (res) => {
    let s = "";
    res.on("data", (d) => (s += d)).on("end", () => resolve({ status: res.statusCode, text: s }));
  });
  r.on("error", reject).end(body);
});
let ip = 0;
const publik = (h = {}) => ({ host: "contoh.trycloudflare.com", "x-forwarded-for": `203.0.113.${++ip}`, ...h });

test("panitia tidak terlihat dari internet", async () => {
  for (const p of ["/panitia/", "/panitia/app.js", "/panitia", "/%70anitia/", "/voter/../panitia/", "/voter/%2e%2e%2fpanitia/", "/voter%5c..%5cpanitia/", "/PANITIA/", "/api/panitia/status", "/api//panitia/status"])
    assert.equal((await minta(p, { headers: publik() })).status, 404, p);
  const ganda = await minta("//panitia/", { headers: publik() }); // dialihkan ke aplikasi pemilih
  assert.deepEqual([ganda.status, ganda.text], [302, ""]);
  const login = { method: "POST", body: '{"password":"sandi-uji"}' };
  assert.equal((await minta("/api/panitia/login", { ...login, headers: publik() })).status, 404);
  // Host dipalsukan menjadi localhost, tetapi header tunnel tetap ada
  assert.equal((await minta("/api/panitia/login", { ...login, headers: publik({ host: "localhost" }) })).status, 404);
  assert.equal((await minta("/api/panitia/login", { ...login, headers: { host: "situs-lain.example" } })).status, 404);
  assert.equal((await minta("/api/panitia/login", { ...login, headers: { host: "localhost:3000" } })).status, 200);
});

test("nilai demo tidak berlaku setelah disiapkan online", async () => {
  const r = await minta("/api/panitia/login", { method: "POST", body: '{"password":"panitia-demo"}', headers: { host: "localhost" } });
  assert.equal(r.status, 403);
  const { openShare } = await import("../server/election.js");
  assert.equal(openShare(1, "amanat-satu"), null);
  assert.ok(openShare(1, "a1"));
});

test("masuk dari internet perlu kode undangan, data publik tidak", async () => {
  for (const [method, path] of [["GET", "/api/demo"], ["POST", "/api/auth/kyc/start"], ["POST", "/api/auth/pin-login"]]) {
    const r = await minta(path, { method, body: method === "POST" ? "{}" : undefined, headers: publik() });
    assert.deepEqual([r.status, JSON.parse(r.text).code], [403, "undangan"], path);
  }
  assert.equal((await minta("/api/demo", { headers: publik({ "x-kode-undangan": "UJI-undangan " }) })).status, 200);
  assert.equal((await minta("/api/demo", { headers: { host: "10.0.2.2:3000" } })).status, 200);
  for (const p of ["/api/board", "/voter/", "/verifier/"]) assert.equal((await minta(p, { headers: publik() })).status, 200, p);
});

test("tebakan kode undangan dibatasi per alamat, walau header depan dipalsukan", async () => {
  let terakhir;
  for (let i = 0; i < 11; i++)
    terakhir = await minta("/api/demo", { headers: { host: "x.example", "x-forwarded-for": `1.1.1.${i}, 198.51.100.9`, "x-kode-undangan": "salah" + i } });
  assert.equal(terakhir.status, 429);
});
