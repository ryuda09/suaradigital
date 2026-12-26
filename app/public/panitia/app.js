import { esc, icon, logo, api as rawApi, busy, showError, hasilView, waktu, lencana, tanggal, blobDari } from "/assets/ui.js";

const root = document.getElementById("app");
const $ = (s) => root.querySelector(s);
let token = null; // hanya di memori
const api = (m, p, b) => rawApi(m, p, b, token).catch((e) => { if (e.status === 401 && token) { token = null; login(e.message); } throw e; });
const shell = (html) => (root.innerHTML = `<div class="screen px-page-margin py-section gap-section"><header class="flex items-center gap-gutter-md print:hidden">${logo(32)}<h1 class="font-headline text-title-lg text-light-primary">Panitia SuaraDigital</h1></header>
  ${token ? `<nav aria-label="Bagian panitia" class="grid grid-cols-2 gap-gutter-xs p-gutter-xs rounded-md bg-light-surface-muted print:hidden">${[["pemilu", "Pemilu"], ["petisi", jumlahPetisi ? `Petisi (${jumlahPetisi})` : "Petisi"]].map(([id, t]) => `<button type="button" data-bagian="${id}" ${id === bagian ? 'aria-current="page"' : ""} class="min-h-[40px] rounded font-headline text-label-md ${id === bagian ? "bg-light-surface-card text-light-primary shadow-sm" : "text-light-on-surface-muted"}">${t}</button>`).join("")}</nav>` : ""}
  <main class="flex flex-col gap-section">${html}</main></div>`);
let bagian = "pemilu", jumlahPetisi = 0;
root.addEventListener("click", (e) => {
  const b = e.target.closest("[data-bagian]");
  if (!b) return;
  bagian = b.dataset.bagian;
  (bagian === "petisi" ? petisi : status)().catch(() => {});
});

function login(message) {
  shell(`<section class="card"><form id="form" class="flex flex-col gap-gutter-lg"><h2 class="font-headline text-headline-md">Masuk panitia</h2>
    <label class="flex flex-col gap-gutter-sm"><span class="font-label text-label-md">Kata sandi</span><input id="pw" type="password" autocomplete="current-password" class="field"></label>
    <p id="err" class="error" role="alert" hidden></p><button id="go" class="btn-primary">Masuk</button></form></section>`);
  showError($("#err"), message);
  $("#form").addEventListener("submit", (e) => { e.preventDefault(); busy($("#go"), $("#err"), async () => {
    token = (await rawApi("POST", "/api/panitia/login", { password: $("#pw").value })).token;
    await status();
  }); });
}

/** Titik koma sebagai pemisah dan BOM, supaya langsung rapi di Excel berbahasa Indonesia. */
function unduhCsv(h) {
  const baris = [["Dapil", "Nomor", "Kandidat", "Partai", "Suara", "Suara dapil", "Pemilih terdaftar"],
    ...h.contests.flatMap((c) => c.candidates.map((k) => [c.name, k.number, k.name, k.party, c.totals[k.id], c.suara, c.dpt ?? ""]))];
  const teks = "\ufeff" + baris.map((b) => b.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(";")).join("\r\n");
  const url = URL.createObjectURL(new Blob([teks], { type: "text/csv;charset=utf-8" }));
  Object.assign(document.createElement("a"), { href: url, download: "hasil-suaradigital.csv" }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function status() {
  const [s, daftar] = await Promise.all([api("GET", "/api/panitia/status"), rawApi("GET", "/api/pemilu")]);
  if (bagian !== "pemilu") return;
  jumlahPetisi = s.petisi_menunggu;
  const row = (a, b) => `<div class="flex justify-between gap-gutter-md border-t border-light-outline-subtle pt-gutter-md"><span class="muted">${a}</span><span class="font-body text-body-md font-semibold text-right">${esc(b)}</span></div>`;
  let html = `<section class="card flex flex-col gap-gutter-md print:hidden"><h2 class="font-headline text-headline-md">${esc(s.name)}</h2>
    ${row("Status", { dibuka: "Dibuka", ditutup: "Ditutup, belum dihitung", dihitung: "Selesai dihitung" }[s.state])}${row("Pemilih yang sudah memilih", s.voters)}${row("Surat suara tercatat (termasuk pilih ulang)", s.recorded)}${row("Jadwal penutupan", waktu(s.closes_at))}
    <button id="refresh" type="button" class="btn-secondary">${icon("refresh")}Muat ulang</button></section><p id="err" class="error" role="alert" hidden></p>`;
  // Total yang sangat kecil bisa membuka pilihan orangnya
  const kecil = s.contests.filter((c) => s.per_dapil[c.dapil_id] > 0 && s.per_dapil[c.dapil_id] < 5);
  if (s.state !== "dihitung" && kecil.length) html += `<aside class="note bg-info-container text-on-info-container">${icon("info", "text-[20px] mt-0.5")}<p>Suara masih sedikit (${kecil.map((c) => `${esc(c.name)}: ${s.per_dapil[c.dapil_id]}`).join(", ")}). Dengan jumlah sekecil itu, hasilnya bisa menunjukkan siapa memilih siapa.</p></aside>`;
  if (s.state === "dibuka") html += `<section class="card flex flex-col gap-gutter-lg"><div class="flex flex-col gap-gutter-xs"><h2 class="font-headline text-title-md">Tutup pemungutan suara</h2><p class="muted">Setelah ditutup, tidak ada suara baru atau pilih ulang. Tindakan ini tidak dapat dibatalkan.</p></div>
    <label class="flex items-center gap-gutter-md font-body text-body-md"><input id="sure" type="checkbox" class="w-5 h-5 rounded-sm text-light-primary focus:ring-light-primary">Saya yakin ingin menutup sekarang</label><button id="close" type="button" disabled class="btn-primary">Tutup sekarang</button></section>`;
  if (s.state === "ditutup") html += `<section class="card"><form id="form" class="flex flex-col gap-gutter-lg"><div class="flex flex-col gap-gutter-xs"><h2 class="font-headline text-title-md">Penghitungan suara</h2><p class="muted">Minimal ${s.threshold} dari ${s.trustees.length} pemegang kunci mengisi frasa sandinya. Identitas pada amplop luar dihapus permanen sebelum penghitungan.</p></div>
    ${s.trustees.map((t) => `<label class="flex flex-col gap-gutter-sm"><span class="font-label text-label-md">${t.id}. ${esc(t.name)}</span><input type="password" autocomplete="off" data-id="${t.id}" class="field"></label>`).join("")}
    <button id="tally" class="btn-primary">${icon("calculate")}Hitung suara</button></form></section>`;
  let h = null;
  if (s.state === "dihitung") {
    h = await rawApi("GET", "/api/hasil");
    html += `<div class="hidden print:block text-center"><h1 class="font-headline text-headline-lg">Berita Acara Penghitungan Suara</h1><p class="muted">Simulasi. Semua kandidat, partai, dan pemilih fiktif.</p></div>
      ${hasilView(h)}
      <section class="hidden print:flex flex-col gap-gutter-lg break-inside-avoid"><p class="font-body text-body-md">Hasil dibuka bersama oleh pemegang kunci berikut:</p>
        <div class="grid grid-cols-2 gap-section">${h.pemegang_kunci.map((n) => `<div class="pt-12 border-b border-light-on-surface pb-gutter-xs font-body text-body-md">${esc(n)}</div>`).join("")}</div>
        <p class="font-body text-label-sm break-all">Sidik jari berkas audit (SHA-256): ${esc(h.audit_hash)}. Entri papan nomor ${h.entri}.</p></section>
      <section class="card flex flex-col gap-gutter-md print:hidden"><h2 class="font-headline text-title-md">Dokumen hasil</h2>
        <button id="print" type="button" class="btn-primary">Cetak berita acara / simpan PDF</button>
        <button id="csv" type="button" class="btn-secondary">Unduh hasil (CSV)</button>
        <a href="/hasil/" target="_blank" rel="noopener" class="btn-secondary">Buka halaman hasil publik</a>
        <a href="/verifier/#hasil" target="_blank" rel="noopener" class="btn-secondary">Buka audit publik</a></section>`;
  }
  html += `<section class="card flex flex-col gap-gutter-lg print:hidden"><div class="flex flex-col gap-gutter-xs"><h2 class="font-headline text-title-md">Pemilu baru</h2><p class="muted">Masukkan kandidat dan mulai kapan saja. Data pemilu sebelumnya tetap tersimpan.</p></div>
    <button id="baru" type="button" class="${s.state === "dihitung" ? "btn-primary" : "btn-secondary"}">${icon("add")}Selenggarakan pemilu baru</button></section>`;
  const lama = daftar.filter((p) => !p.aktif);
  if (lama.length) html += `<section class="card flex flex-col gap-gutter-md print:hidden"><h2 class="font-headline text-title-md">Pemilu sebelumnya</h2>${lama.map((p) => `<div class="flex flex-col gap-gutter-xs border-t border-light-outline-subtle pt-gutter-md"><span class="font-body text-body-md font-semibold break-words">${esc(p.name)}</span><span class="muted">Dibuka ${tanggal(p.opens_at)}. ${p.state === "dihitung" ? "Selesai dihitung." : "Diganti sebelum dihitung."}</span>${p.state === "dihitung" ? `<a href="/hasil/?id=${encodeURIComponent(p.election_id)}" target="_blank" rel="noopener" class="link self-start">Lihat hasil</a>` : ""}</div>`).join("")}</section>`;
  shell(html);
  $("#baru").addEventListener("click", () => formPemilu(s));
  $("#refresh").addEventListener("click", (e) => busy(e.currentTarget, $("#err"), status));
  $("#print")?.addEventListener("click", () => print());
  $("#csv")?.addEventListener("click", () => unduhCsv(h));
  $("#sure")?.addEventListener("change", (e) => ($("#close").disabled = !e.target.checked));
  $("#close")?.addEventListener("click", (e) => busy(e.currentTarget, $("#err"), async () => { await api("POST", "/api/panitia/close", {}); await status(); }));
  $("#form")?.addEventListener("submit", (e) => { e.preventDefault(); busy($("#tally"), $("#err"), async () => {
    const trustees = [...root.querySelectorAll("[data-id]")].filter((i) => i.value).map((i) => ({ id: Number(i.dataset.id), passphrase: i.value }));
    await api("POST", "/api/panitia/tally", { trustees });
    await status();
  }); });
}

const CONTOH = [
  { nama: "Arum Lestari", partai: "Partai Kota Hijau", foto: "/assets/img/kandidat-1.jpg" },
  { nama: "Bayu Prasetya", partai: "Gerakan Warga Mandiri", foto: "/assets/img/kandidat-2.jpg" },
  { nama: "Citra Maharani", partai: "Koalisi Layanan Publik", foto: "/assets/img/kandidat-3.jpg" },
];
/** Potong tengah menjadi persegi 256 px. Foto ikut tersimpan di papan pengumuman, jadi harus kecil. */
async function kecilkanFoto(f) {
  const img = await createImageBitmap(f).catch(() => { throw new Error("Foto harus berupa gambar JPG atau PNG."); });
  const s = Math.min(img.width, img.height), c = Object.assign(document.createElement("canvas"), { width: 256, height: 256 }), x = c.getContext("2d");
  x.fillStyle = "#fff";
  x.fillRect(0, 0, 256, 256);
  x.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 256, 256);
  return c.toDataURL("image/jpeg", 0.8);
}

function formPemilu(s) {
  const belum = s.state !== "dihitung";
  let kandidat = [{}, {}, {}].map(() => ({ nama: "", partai: "", foto: null }));
  const lokal = (d) => new Date(d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  shell(`<form id="form" class="flex flex-col gap-section" novalidate>
    <section class="card flex flex-col gap-gutter-lg"><h2 class="font-headline text-headline-md">Pemilu baru</h2>
      <label class="flex flex-col gap-gutter-sm"><span class="font-label text-label-md">Nama pemilu</span><input id="nama" maxlength="80" autocomplete="off" class="field"></label>
      <label class="flex flex-col gap-gutter-sm"><span class="font-label text-label-md">Ditutup otomatis pada</span><input id="tutup" type="datetime-local" value="${lokal(new Date(Date.now() + 7 * 864e5))}" class="field"><span class="font-body text-label-sm text-light-on-surface-muted">Bisa ditutup lebih awal.</span></label></section>
    <section class="flex flex-col gap-gutter-lg"><div class="flex items-center justify-between gap-gutter-md"><h2 class="font-headline text-title-md">Kandidat</h2><button id="contoh" type="button" class="link">Isi 3 kandidat contoh</button></div>
      <div id="kandidat" class="flex flex-col gap-gutter-lg"></div><button id="tambah" type="button" class="btn-secondary">${icon("add")}Tambah kandidat</button></section>
    ${belum ? `<label class="note bg-info-container text-on-info-container cursor-pointer"><input id="ganti" type="checkbox" class="w-5 h-5 mt-0.5 shrink-0 rounded-sm text-light-primary focus:ring-light-primary"><span>${esc(s.name)} belum dihitung. Saya setuju menggantinya. ${s.voters} suara di dalamnya tidak akan dihitung.</span></label>` : ""}
    <p id="err" class="error" role="alert" hidden></p>
    <div class="flex flex-col gap-gutter-md"><button id="mulai" class="btn-primary">Mulai pemilu sekarang</button><button id="batal" type="button" class="btn-secondary">Batal</button></div></form>`);
  const gambar = () => {
    $("#kandidat").innerHTML = kandidat.map((k, i) => `<fieldset data-i="${i}" class="card flex flex-col gap-gutter-md"><div class="flex items-center justify-between"><legend class="font-headline text-title-md">Kandidat ${String(i + 1).padStart(2, "0")}</legend>${kandidat.length > 2 ? `<button type="button" data-hapus class="link !py-0" aria-label="Hapus kandidat ${i + 1}">Hapus</button>` : ""}</div>
      <label class="flex flex-col gap-gutter-sm"><span class="font-label text-label-md">Nama</span><input data-f="nama" maxlength="60" autocomplete="off" value="${esc(k.nama)}" class="field"></label>
      <label class="flex flex-col gap-gutter-sm"><span class="font-label text-label-md">Partai atau pengusung</span><input data-f="partai" maxlength="60" autocomplete="off" value="${esc(k.partai)}" class="field"></label>
      <div class="flex items-center gap-gutter-md">${k.foto ? `<img src="${esc(k.foto)}" alt="Foto kandidat ${i + 1}" class="w-14 h-14 rounded-md object-cover border border-light-outline-subtle shrink-0">` : ""}
        <label class="btn-secondary cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-offset-2">${icon("image")}${k.foto ? "Ganti foto" : "Pilih foto (opsional)"}<input data-foto type="file" accept="image/jpeg,image/png" class="sr-only"></label></div></fieldset>`).join("");
    $("#tambah").hidden = kandidat.length >= 10;
    $("#kandidat").querySelectorAll("[data-i]").forEach((el) => {
      const i = Number(el.dataset.i), k = kandidat[i];
      el.querySelectorAll("[data-f]").forEach((inp) => inp.addEventListener("input", () => (k[inp.dataset.f] = inp.value)));
      el.querySelector("[data-hapus]")?.addEventListener("click", () => { kandidat.splice(i, 1); gambar(); });
      el.querySelector("[data-foto]").addEventListener("change", async (e) => {
        const f = e.target.files[0];
        if (!f) return;
        showError($("#err"));
        try { k.foto = await kecilkanFoto(f); if ($("#kandidat")) gambar(); } catch (err) { showError($("#err"), err.message); }
      });
    });
  };
  gambar();
  scrollTo(0, 0);
  $("#contoh").addEventListener("click", () => {
    kandidat = CONTOH.map((k) => ({ ...k }));
    if (!$("#nama").value) $("#nama").value = "Simulasi Pemilihan Wali Kota";
    gambar();
  });
  $("#tambah").addEventListener("click", () => { kandidat.push({ nama: "", partai: "", foto: null }); gambar(); $("#kandidat").lastElementChild.querySelector("input").focus(); });
  $("#batal").addEventListener("click", () => status().catch(() => {}));
  $("#form").addEventListener("submit", (e) => { e.preventDefault(); busy($("#mulai"), $("#err"), async () => {
    const t = new Date($("#tutup").value);
    if (isNaN(t)) throw new Error("Isi waktu penutupan.");
    await api("POST", "/api/panitia/pemilu", { nama: $("#nama").value, tutup: t.toISOString(), kandidat, ganti: $("#ganti")?.checked });
    await status();
    scrollTo(0, 0);
  }); });
}

async function petisi(pesan) {
  const list = await api("GET", "/api/panitia/petisi");
  if (bagian !== "petisi") return;
  const n = (jumlahPetisi = list.filter((p) => p.status === "menunggu").length);
  shell(`<div class="flex items-center justify-between gap-gutter-md"><h2 class="font-headline text-headline-md">${n ? `${n} petisi menunggu` : "Tidak ada yang menunggu"}</h2><button id="refresh" type="button" class="btn-secondary !w-auto">${icon("refresh")}Muat ulang</button></div>
    <p id="err" class="error" role="alert" hidden></p>
    ${list.map((p) => `<article data-id="${esc(p.id)}" class="card flex flex-col gap-gutter-lg">${lencana(p.status)}
      <div class="flex flex-col gap-gutter-xs"><h3 class="font-headline text-title-lg break-words">${esc(p.judul)}</h3><p class="muted break-words">Kepada ${esc(p.tujuan)}</p><p class="muted">Oleh ${esc(p.pembuat)} (${esc(p.dapil)}), ${tanggal(p.dibuat)}. ${p.dukungan} dukungan.</p>${p.diputuskan ? `<p class="muted">Ditutup ${tanggal(p.diputuskan)}. ${p.disembunyikan ? "Disembunyikan dari pemilih." : p.terlihat ? `Ditampilkan sampai ${tanggal(p.tampil_sampai)}.` : "Masa tampil sudah habis."}</p>` : ""}</div>
      <p class="font-body text-body-md whitespace-pre-line break-words">${esc(p.isi)}</p>
      ${p.lampiran ? `<div><button type="button" data-lampiran class="btn-secondary">${icon("attach_file")}<span class="truncate">${esc(p.lampiran.nama)}</span></button></div>` : ""}
      ${p.alasan ? `<p class="error break-words">Alasan: ${esc(p.alasan)}</p>` : ""}
      ${p.status === "menunggu" ? `<p class="muted">Keputusan menutup petisi dan tidak bisa diubah.</p><button type="button" data-putus="ya" class="btn-primary">Setujui dan tutup</button>` : ""}
      ${p.disembunyikan || (p.diputuskan && p.terlihat) ? `<button type="button" data-sembunyi="${p.disembunyikan ? "" : "1"}" class="btn-secondary">${p.disembunyikan ? "Tampilkan lagi" : "Sembunyikan dari pemilih"}</button>` : ""}
      ${p.status === "menunggu" ? `<form class="flex flex-col gap-gutter-sm"><label class="flex flex-col gap-gutter-sm"><span class="font-label text-label-md">Alasan penolakan (terlihat oleh pemilih)</span><input maxlength="300" autocomplete="off" class="field"></label><button data-putus="tidak" class="btn-secondary">Tolak dan tutup</button></form>` : ""}</article>`).join("")}`);
  showError($("#err"), pesan);
  $("#refresh").addEventListener("click", () => petisi().catch((e) => showError($("#err"), e.message)));
  root.querySelectorAll("article[data-id]").forEach((a) => {
    const id = a.dataset.id;
    const kirim = (btn, body, aksi = "putuskan") => busy(btn, $("#err"), async () => {
      try { await api("POST", `/api/panitia/petisi/${aksi}`, { id, ...body }); }
      catch (e) { $("#err").scrollIntoView({ block: "center" }); throw e; }
      await petisi();
    });
    a.querySelector('[data-putus="ya"]')?.addEventListener("click", (e) => kirim(e.currentTarget, { setuju: true }));
    a.querySelector("[data-sembunyi]")?.addEventListener("click", (e) => kirim(e.currentTarget, { sembunyi: !!e.currentTarget.dataset.sembunyi }, "sembunyikan"));
    a.querySelector("form")?.addEventListener("submit", (e) => { e.preventDefault(); kirim(a.querySelector('[data-putus="tidak"]'), { setuju: false, alasan: a.querySelector("input").value }); });
    a.querySelector("[data-lampiran]")?.addEventListener("click", (e) => busy(e.currentTarget, $("#err"), async () => {
      const l = await api("GET", `/api/panitia/petisi/lampiran?id=${encodeURIComponent(id)}`), url = URL.createObjectURL(blobDari(l));
      if (l.tipe === "application/pdf") { Object.assign(document.createElement("a"), { href: url, download: l.nama }).click(); return; }
      a.querySelector("[data-lampiran]").parentElement.innerHTML = `<img src="${url}" alt="Lampiran petisi" class="w-full rounded-md border border-light-outline-subtle">`;
    }));
  });
}
login();
