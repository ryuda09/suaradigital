// Verifier App: hanya membaca data publik. Tidak mengenal sesi, NIK, atau kunci.
import { native, esc, icon, logo, api, busy, showError, startCamera, hasilView, tanggal, tombolSegarkan, putar } from "/assets/ui.js";
import { verifyBoard, trackingCode, auditElection } from "/shared/crypto.js";

const root = document.getElementById("app");
const $ = (s) => root.querySelector(s);
root.innerHTML = `<div class="screen px-page-margin py-section gap-section">
  <header class="flex items-center gap-gutter-md">${logo(32)}<div><h1 class="font-headline text-title-lg text-light-primary">Verifier SuaraDigital</h1><p class="muted">Aplikasi terpisah, hanya membaca data publik.</p></div><span class="ml-auto">${tombolSegarkan}</span></header>
  <main class="flex flex-col gap-section">
    <label id="pilih" class="flex flex-col gap-gutter-sm" hidden><span class="font-label text-label-md">Pemilu</span><select id="pemilu" class="field pr-10"></select></label>
    <section class="card flex flex-col gap-gutter-lg"><h2 class="font-headline text-headline-md">Periksa surat suara</h2>
      <video id="cam" playsinline muted class="w-full aspect-square object-cover rounded-md bg-light-surface-muted" hidden></video>
      <button id="scan" type="button" class="btn-primary">${icon("qr_code_scanner")}<span>Pindai kode QR</span></button>
      <p class="muted">Hanya punya satu perangkat? Di aplikasi pemilih tekan “Simpan gambar QR”, lalu pilih gambarnya di sini. Kamera emulator hanya menampilkan ruangan virtual.</p>
      <label class="btn-secondary cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-offset-2">${icon("image")}Pilih gambar QR<input id="file" type="file" accept="image/*" class="sr-only"></label>
      <form id="form" class="flex flex-col gap-gutter-sm" novalidate><label for="code" class="font-label text-label-md">Atau ketik kode pelacakan</label>
        <div class="flex gap-gutter-sm"><input id="code" autocomplete="off" spellcheck="false" placeholder="A8F2-91C4-E7B0" class="field font-mono text-mono-md uppercase min-w-0"><button id="check" class="btn-primary !w-auto">Periksa</button></div></form>
      <p id="err" class="error" role="alert" hidden></p><div id="result" aria-live="polite"></div></section>
    <section id="hasil" class="empty:hidden flex flex-col gap-gutter-lg"></section>
    <section class="card flex flex-col gap-gutter-md"><h2 class="font-headline text-title-md">Papan pengumuman publik</h2><p id="board-info" class="muted">Memuat…</p><ol id="board" class="flex flex-col max-h-72 overflow-auto"></ol></section>
  </main></div>`;

const verdict = (ok, title, text) => `<div class="note ${ok ? "bg-verified-container text-on-verified-container" : "bg-light-error-container text-light-on-error-container"}">${icon(ok ? "check_circle" : "error", "text-[22px] mt-0.5")}<div class="flex flex-col gap-gutter-xs"><h3 class="font-headline text-label-lg">${title}</h3><p>${text}</p></div></div>`;

// "" berarti pemilu aktif. Alamat ?id=... membuka pemilu tertentu.
let dipilih = new URLSearchParams(location.search).get("id") ?? "";
const alamat = (path, id = dipilih) => (id ? `${path}?id=${encodeURIComponent(id)}` : path);
async function muatDaftar() {
  const daftar = await api("GET", "/api/pemilu");
  $("#pilih").hidden = daftar.length < 2;
  $("#pemilu").innerHTML = daftar.map((p) => `<option value="${p.aktif ? "" : esc(p.election_id)}">${esc(p.name)} (${p.aktif ? "terbaru" : tanggal(p.opens_at)})</option>`).join("");
  if (daftar.some((p) => p.aktif && p.election_id === dipilih)) dipilih = "";
  $("#pemilu").value = dipilih;
  return daftar.map((p) => (p.aktif ? "" : p.election_id));
}

async function check(raw) {
  $("#result").innerHTML = "";
  const text = raw.trim();
  const full = text.match(/(?:^|#)([0-9a-f]{64})$/i)?.[1]?.toLowerCase();
  const short = full ?? text.replace(/[-\s]/g, "").toLowerCase();
  if (!full && !/^[0-9a-f]{12}$/.test(short)) throw new Error("Kode tidak dikenali. Contoh format: A8F2-91C4-E7B0.");
  $("#code").value = trackingCode(short);
  // Seluruh papan diunduh dan diperiksa di sini, sehingga server tidak tahu kode mana yang dicari.
  // Kode dari pemilu sebelumnya tetap ditemukan: pemilu yang dipilih diperiksa dulu, lalu yang lain.
  const cari = (b) => b.find((e) => e.type === "surat_suara" && e.data.tracking_hash.startsWith(short));
  let board = await api("GET", alamat("/api/board"));
  if (!cari(board)) for (const id of (await muatDaftar()).filter((x) => x !== dipilih)) {
    const lain = await api("GET", alamat("/api/board", id));
    if (cari(lain)) { board = lain; dipilih = $("#pemilu").value = id; await showResults(board); break; }
  }
  showBoard(board);
  if (!(await verifyBoard(board))) {
    $("#result").innerHTML = verdict(false, "Papan pengumuman rusak", "Rantai hash tidak utuh. Laporkan ke pengawas pemilu.");
    return;
  }
  const hit = cari(board);
  if (!hit) {
    $("#result").innerHTML = verdict(false, "Kode tidak ditemukan", "Periksa kembali kodenya. Bila sudah benar, surat suara Anda mungkin tidak tercatat. Pilih ulang atau hubungi pengawas.");
    return;
  }
  let extra = "Selama pemilihan dibuka, hanya suara terakhir setiap pemilih yang akan dihitung.";
  if (board.some((e) => e.type === "hasil")) {
    const { ballots } = await api("GET", alamat("/api/audit"));
    extra = ballots.some((b) => b.tracking_hash === hit.data.tracking_hash) ? "Surat suara ini ikut dihitung dalam hasil akhir." : "Surat suara ini tidak dihitung karena sudah digantikan oleh suara yang lebih baru.";
  } else if (board.some((e) => e.data.diganti_oleh)) extra = "Pemilu ini diganti dengan pemilu baru sebelum dihitung, jadi suara ini tidak dihitung.";
  else if (board.some((e) => e.type === "penutupan")) extra = "Pemungutan suara sudah ditutup dan menunggu penghitungan.";
  $("#result").innerHTML = verdict(true, "Tercatat utuh", `Surat suara ada di papan pengumuman ${esc(board[0].data.name)}, entri nomor ${hit.seq} dari ${board.length}. ${extra}`) + `
    <dl class="flex flex-col gap-gutter-md pt-gutter-lg">${[
      ["Rantai hash papan", "Utuh, dihitung ulang di perangkat ini"],
      ["Sidik jari surat suara (SHA-256)", hit.data.tracking_hash],
      ["Hash entri papan", hit.entry_hash],
      ["Hash entri sebelumnya", hit.prev_hash],
    ].map(([k, v]) => `<div class="border-t border-light-outline-subtle pt-gutter-md"><dt class="font-label text-label-md text-light-on-surface-muted">${k}</dt><dd class="${/^[0-9a-f]{64}$/.test(v) ? "font-mono text-mono-md break-all" : "font-body text-body-md"}">${esc(v)}</dd></div>`).join("")}</dl>
    <p class="muted pt-gutter-lg">Kandidat yang dipilih sengaja tidak ditampilkan. Bila kode ini bisa membuka pilihan, pemilih dapat dipaksa atau dibayar untuk membuktikannya.</p>`;
}
const runCheck = (raw) => busy($("#check"), $("#err"), () => check(raw));

const LABEL = { pembukaan: "Pemilu dibuka, kunci publik diterbitkan", penutupan: "Pemungutan suara ditutup", hasil: "Hasil diumumkan" };
async function showBoard(board) {
  $("#board").innerHTML = board.toReversed().map((e) => `<li class="flex items-baseline gap-gutter-md border-t border-light-outline-subtle py-gutter-sm"><span class="muted tabular-nums w-8 shrink-0">${e.seq}</span><span class="${e.type === "surat_suara" ? "font-mono text-mono-md" : "font-body text-body-md"}">${e.type === "surat_suara" ? trackingCode(e.data.tracking_hash) : esc(LABEL[e.type] ?? e.type)}</span></li>`).join("");
  const n = board.filter((e) => e.type === "surat_suara").length;
  const ok = await verifyBoard(board);
  $("#board-info").textContent = `${n} surat suara tercatat, termasuk yang dipilih ulang. ${ok ? "Rantai hash utuh." : "PERINGATAN: rantai hash rusak."}`;
}

async function showResults(board) {
  const id = board[0].data.election_id, ada = board.some((e) => e.type === "hasil");
  if (ada && $("#hasil").dataset.id === id) return; // jangan hapus log audit yang sudah tampil
  $("#hasil").innerHTML = "";
  $("#hasil").dataset.id = ada ? id : "";
  if (!ada) return;
  const h = await api("GET", alamat("/api/hasil", id));
  $("#hasil").innerHTML = `<h2 class="font-headline text-headline-md">Hasil akhir</h2>${hasilView(h)}
    <div class="card flex flex-col gap-gutter-lg"><div class="flex flex-col gap-gutter-xs"><h3 class="font-headline text-title-md">Audit ulang</h3><p class="muted">Hitung ulang seluruh bukti di perangkat ini. Bisa memakan waktu bila suara banyak.</p></div>
    <button id="audit" type="button" class="btn-primary">${icon("fact_check")}Jalankan audit</button><p id="audit-err" class="error" role="alert" hidden></p><ul id="audit-log" class="flex flex-col gap-gutter-md" aria-live="polite"></ul>
    ${native ? "" : `<a href="${esc(alamat("/api/audit", id))}" download="audit-suaradigital.json" class="link !py-0 self-center">Unduh berkas audit (JSON)</a>`}</div>`;
  $("#audit").addEventListener("click", (e) => busy(e.currentTarget, $("#audit-err"), async () => {
    const log = $("#audit-log");
    log.innerHTML = "";
    const line = (ok, t) => log.insertAdjacentHTML("beforeend", `<li class="flex items-start gap-gutter-sm font-body text-body-md">${icon(ok ? "check_circle" : "error", `text-[20px] ${ok ? "text-accent" : "text-light-error"}`)}<span>${esc(t)}</span></li>`);
    const [b, bundle] = await Promise.all([api("GET", alamat("/api/board", id)), api("GET", alamat("/api/audit", id))]);
    const ok = await auditElection(b, bundle, async (label, good) => { line(good, label); await new Promise((r) => setTimeout(r)); });
    log.insertAdjacentHTML("beforeend", `<li>${ok ? verdict(true, "Audit lulus", "Hasil yang diumumkan sesuai dengan surat suara terenkripsi.") : verdict(false, "Audit gagal", "Ada bukti yang tidak cocok. Hasil tidak dapat dipercaya.")}</li>`);
  }));
  if (location.hash === "#hasil") $("#hasil").scrollIntoView();
}

const decode = (source, w, h) => {
  const scale = Math.min(1, 1000 / Math.max(w, h)), c = document.createElement("canvas");
  c.width = w * scale; c.height = h * scale;
  const x = c.getContext("2d", { willReadFrequently: true });
  x.drawImage(source, 0, 0, c.width, c.height);
  return jsQR(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height)?.data;
};
let stop, timer;
function stopScan() {
  stop?.(); clearInterval(timer); stop = null;
  $("#cam").hidden = true;
  $("#scan span:last-child").textContent = "Pindai kode QR";
}
$("#scan").addEventListener("click", (e) => busy(e.currentTarget, $("#err"), async () => {
  if (stop) return stopScan();
  const v = $("#cam");
  stop = await startCamera(v, "environment");
  v.hidden = false;
  $("#scan span:last-child").textContent = "Hentikan pemindaian";
  timer = setInterval(() => {
    const found = v.videoWidth && decode(v, v.videoWidth, v.videoHeight);
    if (found) { stopScan(); runCheck(found); }
  }, 250);
}));
$("#file").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  $("#result").innerHTML = "";
  showError($("#err"));
  try {
    const img = await createImageBitmap(f);
    const found = decode(img, img.width, img.height);
    if (!found) throw new Error();
    runCheck(found);
  } catch { showError($("#err"), "Kode QR tidak ditemukan pada gambar itu."); }
});
$("#form").addEventListener("submit", (e) => { e.preventDefault(); runCheck($("#code").value); });

const fromHash = () => /^#[0-9a-f]{64}$/i.test(location.hash) && runCheck(location.hash);
addEventListener("hashchange", fromHash);
async function refresh() {
  try {
    await muatDaftar();
    const board = await api("GET", alamat("/api/board"));
    await showBoard(board);
    await showResults(board);
  } catch (e) { $("#board-info").textContent = e.message; }
}
$("#pemilu").addEventListener("change", (e) => { dipilih = e.target.value; $("#result").innerHTML = ""; refresh(); });
$("[data-segarkan]").addEventListener("click", (e) => putar(e.currentTarget, refresh));
window.onAppResume = refresh;
document.addEventListener("visibilitychange", () => (document.hidden ? stop && stopScan() : native || refresh()));
await refresh();
fromHash();
