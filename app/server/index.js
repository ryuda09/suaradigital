import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { timingSafeEqual } from "node:crypto";
import { ROOT, HttpError, fail, token, sha, limiter } from "./util.js";
import { ADMIN_PASSWORD } from "./seed.js";
import { rahasia } from "./rahasia.js";
import * as board from "./board.js";
import * as auth from "./auth.js";
import * as collector from "./collector.js";
import * as petisi from "./petisi.js";
import * as tally from "./tally.js";
import { election, contest, isClosed, state, namaDapil, mulaiPemilu, daftarPemilu, ruangDari } from "./election.js";

const adminTokens = new Map();
const adminLimit = limiter(8, 10 * 60_000);
const voter = (h) => (c) => h(auth.requireSession(c.token), c.body);
const admin = (h) => (c) => ((adminTokens.get(c.token) ?? 0) > Date.now() ? h(c.body) : fail(401, "Masuk sebagai panitia terlebih dahulu."));

const publicElection = () => ({
  election_id: election.election_id, name: election.name, closes_at: election.closes_at,
  state: state(), now: Date.now(), threshold: election.threshold, contests: election.contests,
  trustees: election.trustees.map(({ id, name }) => ({ id, name })), recorded: board.count("surat_suara"),
});

const routes = {
  "GET /api/election": publicElection,
  "GET /api/demo": () => auth.demoCitizens(),
  // Auth & e-KYC
  "POST /api/auth/kyc/start": (c) => auth.kycStart(c.body),
  "POST /api/auth/kyc/resend": (c) => auth.kycResend(c.body),
  "POST /api/auth/kyc/otp": (c) => auth.kycOtp(c.body),
  "POST /api/auth/kyc/ktp": (c) => auth.kycKtp(c.body),
  "POST /api/auth/kyc/liveness": (c) => auth.kycLiveness(c.body),
  "POST /api/auth/pin-login": (c) => auth.pinLogin(c.body),
  "POST /api/auth/pin": voter(auth.setPin),
  "POST /api/auth/logout": voter(auth.logout),
  "POST /api/auth/signing-key": voter((s, b) => (isClosed() ? fail(403, "Masa pemungutan suara sudah ditutup.") : auth.registerSigningKey(s, b))),
  "GET /api/session": voter((s) => ({
    profile: { ...auth.profile(s), dapil_name: namaDapil(s.dapil_id) },
    election: publicElection(), receipt: collector.receipt(s.voter_ref),
  })),
  "GET /api/ballot": voter((s) => {
    if (isClosed()) fail(403, "Masa pemungutan suara sudah ditutup.");
    return { election_id: election.election_id, public_key: election.public_key, ...contest(s.dapil_id) };
  }),
  // Collector
  "POST /api/collector/ballots": (c) => collector.submit(c.body),
  // Petisi
  "GET /api/petisi": voter((s) => petisi.daftar(s)),
  "POST /api/petisi": voter(petisi.buat),
  "POST /api/petisi/dukung": voter(petisi.dukung),
  "POST /api/petisi/batal": voter(petisi.batalkan),
  "GET /api/petisi/lampiran": (c) => petisi.lampiran(auth.requireSession(c.token), c.query.get("id")),
  "GET /api/panitia/petisi": admin(() => petisi.semua()),
  "POST /api/panitia/petisi/putuskan": admin((b) => petisi.putuskan(b)),
  "POST /api/panitia/petisi/sembunyikan": admin((b) => petisi.sembunyikan(b)),
  "GET /api/panitia/petisi/lampiran": (c) => admin(() => petisi.lampiranPanitia(c.query.get("id")))(c),
  // Publik
  "GET /api/pemilu": daftarPemilu,
  "GET /api/board": (c) => board.all(ruangDari(c.query.get("id"))),
  "GET /api/hasil": (c) => tally.hasil(ruangDari(c.query.get("id"))),
  "GET /api/audit": (c) => tally.auditBundle(ruangDari(c.query.get("id"))),
  // Panitia
  "POST /api/panitia/login": (c) => {
    adminLimit.check("admin");
    if (!timingSafeEqual(Buffer.from(sha(String(c.body.password ?? ""))), Buffer.from(sha(ADMIN_PASSWORD)))) {
      adminLimit.hit("admin");
      fail(403, "Kata sandi panitia salah.");
    }
    const t = token();
    adminTokens.set(t, Date.now() + 60 * 60_000);
    return { token: t };
  },
  "GET /api/panitia/status": admin(() => ({ ...publicElection(), ...collector.stats(), petisi_menunggu: petisi.menunggu() })),
  "POST /api/panitia/pemilu": admin((b) => (tally.sedangMenghitung() ? fail(409, "Penghitungan sedang berjalan.") : mulaiPemilu(b))),
  "POST /api/panitia/close": admin(() => tally.close()),
  "POST /api/panitia/tally": admin((b) => tally.run(b)),
};

// ---------- Mode online ----------
// Permintaan lewat tunnel selalu membawa X-Forwarded-For dan nama host publik.
const LOKAL = new Set(["localhost", "127.0.0.1", "10.0.2.2"]); // 10.0.2.2: emulator Android
const undanganLimit = limiter(10, 15 * 60_000);
const PERLU_UNDANGAN = new Set(["/api/demo", "/api/auth/kyc/start", "/api/auth/pin-login"]);

function jagaPublik(req, path) {
  const host = (req.headers.host ?? "").replace(/:\d+$/, "");
  const diteruskan = req.headers["x-forwarded-for"] ?? req.headers["x-forwarded-host"] ?? req.headers.forwarded;
  if (diteruskan === undefined && LOKAL.has(host)) return;
  if (!rahasia) fail(503, "Server ini belum disiapkan untuk diakses dari internet.");
  if (/^\/(api\/)?panitia(\/|$)/i.test(path)) fail(404, "Tidak ditemukan.");
  if (!PERLU_UNDANGAN.has(path)) return;
  // Alamat terakhir ditambahkan oleh tunnel sendiri, jadi tidak bisa dipalsukan pengirim.
  const ip = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress).split(",").at(-1).trim();
  const kode = String(req.headers["x-kode-undangan"] ?? "").trim().toLowerCase();
  if (!kode) fail(403, "Masukkan kode undangan dari panitia.", "undangan");
  undanganLimit.check(ip);
  if (!timingSafeEqual(Buffer.from(sha(kode)), Buffer.from(sha(rahasia.kode_undangan)))) {
    undanganLimit.hit(ip);
    fail(403, "Kode undangan salah.", "undangan");
  }
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".jpg": "image/jpeg", ".svg": "image/svg+xml" };
const HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-cache",
};

async function readBody(req, max = 256 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const ch of req) {
    if ((size += ch.length) > max) fail(413, "Data terlalu besar.");
    chunks.push(ch);
  }
  try {
    const b = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    if (b && typeof b === "object" && !Array.isArray(b)) return b;
  } catch {}
  fail(400, "JSON tidak valid.");
}

/** Lampiran petisi selalu diunduh, tidak pernah dijalankan sebagai halaman di alamat ini. */
function serveBerkas(id, res) {
  const l = petisi.berkasPublik(id);
  res.writeHead(200, { ...HEADERS, "Content-Security-Policy": "sandbox; default-src 'none'", "Content-Type": l.tipe,
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(l.nama)}` }).end(Buffer.from(l.data));
}

async function serveStatic(path, res) {
  if (path === "/") return res.writeHead(302, { Location: "/voter/" }).end();
  if (path.endsWith("/")) path += "index.html";
  const base = join(ROOT, path.startsWith("/shared/") ? "shared" : "public");
  const file = normalize(join(base, path.replace(/^\/shared\//, "/")));
  if (!file.startsWith(base + sep)) fail(404, "Tidak ditemukan.");
  const data = await readFile(file).catch(() => fail(404, "Tidak ditemukan."));
  res.writeHead(200, { ...HEADERS, "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" }).end(data);
}

export const server = http.createServer(async (req, res) => {
  try {
    const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replaceAll("\\", "/");
    jagaPublik(req, path);
    if (path.startsWith("/berkas/")) return serveBerkas(path.slice(8), res);
    if (!path.startsWith("/api/")) return await serveStatic(path, res);
    const handler = routes[`${req.method} ${path}`] ?? fail(404, "Endpoint tidak ditemukan.");
    const bearer = req.headers.authorization?.replace(/^Bearer /, "");
    let max;
    if (path === "/api/petisi") { // lampiran 2 MB dalam base64; hanya untuk yang sudah masuk
      auth.requireSession(bearer);
      max = 3 * 1024 * 1024;
    } else if (path === "/api/panitia/pemilu") { // foto kandidat
      admin(() => {})({ token: bearer });
      max = 1024 * 1024;
    }
    const body = req.method === "POST" ? await readBody(req, max) : {};
    const out = await handler({ body, token: bearer, query: new URL(req.url, "http://x").searchParams });
    res.writeHead(200, { ...HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(out));
  } catch (e) {
    const known = e instanceof HttpError;
    if (!known) console.error(e);
    if (!res.headersSent)
      res.writeHead(known ? e.status : 500, { ...HEADERS, "Content-Type": "application/json" })
        .end(JSON.stringify({ error: known ? e.message : "Terjadi kesalahan di server.", code: known ? e.code : undefined }));
  }
});

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? "127.0.0.1";
server.listen(PORT, HOST, () => {
  const o = `http://localhost:${server.address().port}`;
  console.log(`SuaraDigital (prototipe)\n  Voter App     ${o}/voter/\n  Verifier App  ${o}/verifier/\n  Panitia       ${o}/panitia/`);
});
