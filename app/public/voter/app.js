import { native, undangan, esc, icon, logo, api as rawApi, busy, showError, startCamera, saveImage, hasilView, lencana, tanggal, blobDari, tombolSegarkan, putar } from "/assets/ui.js";
import { canonical, toHex, trackingCode } from "/shared/crypto.js";

const root = document.getElementById("app");
const TOKEN = "suaradigital.token";
const $ = (s) => root.querySelector(s);

// Semua keadaan hanya di memori; yang disimpan (per tab) hanya token sesi.
const state = { kyc: null, ocr: null, session: null, ballot: null, choice: null, receipt: null, petisi: null };
let cleanup = [];
let current = null;

const api = async (method, path, body) => {
  try {
    return await rawApi(method, path, body, sessionStorage.getItem(TOKEN));
  } catch (e) {
    if (e.status === 401) {
      signOut();
      go("masuk", { message: e.message });
    }
    if (e.code === "undangan" && current !== "undangan") go("undangan");
    throw e;
  }
};
function signOut() {
  sessionStorage.removeItem(TOKEN);
  Object.keys(state).forEach((k) => (state[k] = null));
}

// Isi QR. Alamat HTTPS bisa dibuka kamera ponsel mana pun; tanpa itu (emulator) dipakai tautan aplikasi Verifier.
const server = native ? new URLSearchParams(location.search).get("server") ?? "" : location.origin;
const verifierUrl = !native || server.startsWith("https://") ? `${server}/verifier/` : "suaradigital://verifier/";

// ---------- Navigasi ----------
// Setiap layar punya syarat; bila tidak terpenuhi, pengguna dialihkan ke layar yang benar.
const guards = {
  masuk: () => (state.session ? "beranda" : null),
  pin: () => (state.session ? "beranda" : null),
  undangan: () => (state.session ? "beranda" : null),
  otp: () => (state.kyc?.step === "otp" ? null : "masuk"),
  ktp: () => (state.kyc?.step === "ktp" ? null : "masuk"),
  wajah: () => (state.kyc?.step === "wajah" ? null : "masuk"),
  "buat-pin": () => (state.session ? null : "masuk"),
  beranda: () => (state.session ? null : "masuk"),
  "surat-suara": () => (!state.session ? "masuk" : state.ballot ? null : "beranda"),
  tinjau: () => (!state.session ? "masuk" : state.choice ? null : "beranda"),
  enkripsi: () => (!state.session ? "masuk" : state.choice ? null : "beranda"),
  bukti: () => (!state.session ? "masuk" : state.receipt ? null : "beranda"),
  bantuan: () => null,
  hasil: () => null,
  petisi: () => (state.session ? null : "masuk"),
  "petisi-buat": () => (state.session ? null : "masuk"),
  "petisi-rinci": () => (!state.session ? "masuk" : state.petisi ? null : "petisi"),
};
let muatUlang = null; // diisi layar yang datanya bisa disegarkan
function go(name, opts = {}) {
  let next = name;
  for (let to; (to = guards[next]?.()); ) next = to;
  if (!screens[next]) next = "masuk";
  cleanup.forEach((f) => f());
  cleanup = [];
  current = next;
  muatUlang = null;
  const url = "#" + next;
  if (location.hash !== url) history[opts.replace ? "replaceState" : "pushState"](null, "", url);
  screens[next](opts);
  window.scrollTo(0, 0);
  const h = $("h1");
  if (h) { h.tabIndex = -1; h.style.outline = "none"; h.focus({ preventScroll: true }); }
}
addEventListener("popstate", () => {
  if (current === "enkripsi") return history.pushState(null, "", "#enkripsi"); // jangan putus saat mengirim
  go(location.hash.slice(1) || "masuk", { replace: true });
});
const on = (sel, ev, fn) => $(sel)?.addEventListener(ev, fn);

// ---------- Potongan tampilan ----------
const errorBox = `<p id="err" class="error" role="alert" hidden></p>`;
const topBar = (title, back = true, segarkan = false) => `<header class="flex items-center justify-between gap-gutter-md px-page-margin pt-gutter-xl">
  ${back ? `<button id="back" type="button" aria-label="Kembali" class="btn-icon">${icon("arrow_back")}</button>` : `<span class="w-11 h-11"></span>`}
  <h1 class="font-headline text-title-lg">${title}</h1>
  ${segarkan ? tombolSegarkan : `<span class="w-11 h-11 inline-flex items-center justify-center rounded-full bg-verified-container text-on-verified-container">${icon("shield")}</span>`}</header>`;
root.addEventListener("click", (e) => {
  const b = e.target.closest("[data-segarkan]");
  const layar = current;
  if (b && muatUlang) putar(b, muatUlang).then(() => showError($("#err")), (err) => { if (current === layar) showError($("#err"), err.message); });
});
const kycSteps = (n) => `<ol aria-label="Langkah verifikasi" class="grid grid-cols-4 gap-gutter-sm px-page-margin pt-gutter-lg">
  ${["Data", "OTP", "e-KTP", "Wajah"].map((t, i) => step(`${i + 1}. ${t}`, i, n)).join("")}</ol>`;
const step = (label, i, n) => `<li class="flex flex-col gap-gutter-xs" ${i === n ? 'aria-current="step"' : ""}>
  <span class="font-label text-label-md ${i < n ? "text-on-verified-container" : i === n ? "text-light-primary" : "text-light-on-surface-muted"}">${label}</span>
  <span class="h-1 rounded-full ${i < n ? "bg-accent" : i === n ? "bg-light-primary" : "bg-light-outline-subtle"}"></span></li>`;
const ballotHeader = (title, n, back = true) => `<header class="sticky top-0 z-20 bg-light-surface border-b border-light-outline-subtle px-page-margin pt-gutter-lg pb-gutter-md flex flex-col gap-gutter-md">
  <div class="flex items-center justify-between gap-gutter-md">
    ${back ? `<button id="back" type="button" aria-label="Kembali" class="btn-icon">${icon("arrow_back")}</button>` : `<span class="w-11 h-11"></span>`}
    <h1 class="font-headline text-title-lg">${title}</h1>
    <span class="w-11 h-11 inline-flex items-center justify-center">${icon("lock", "text-[20px] text-accent")}</span></div>
  <ol aria-label="Langkah memilih" class="grid grid-cols-3 gap-gutter-sm">${["Pilih", "Tinjau", "Enkripsi"].map((t, i) => step(`${i + 1}. ${t}`, i, n)).join("")}</ol></header>`;
const photo = (c, size) => c.photo
  ? `<img src="${esc(c.photo)}" alt="" class="${size} rounded-md object-cover border border-light-outline-subtle shrink-0">`
  : `<span class="${size} rounded-md bg-light-primary-container text-light-on-primary-container inline-flex items-center justify-center font-headline text-title-md shrink-0" aria-hidden="true">${esc(c.name.split(" ").map((w) => w[0]).join("").slice(0, 2))}</span>`;
const navBar = (active) => `<nav aria-label="Navigasi utama" class="fixed bottom-0 inset-x-0 z-20 bg-light-surface-card border-t border-light-outline-subtle">
  <div class="max-w-md mx-auto grid grid-cols-4 h-16">
  ${[["beranda", "#beranda", "home", "Beranda"], ["petisi", "#petisi", "campaign", "Petisi"], ["verifikasi", "/verifier/", "qr_code_scanner", "Verifikasi"], ["bantuan", "#bantuan", "help_outline", "Bantuan"]].map(([id, href, ic, t]) => `
    <a href="${href}" ${id === "verifikasi" ? 'target="_blank" rel="noopener"' : `data-go="${id}"`} ${id === active ? 'aria-current="page"' : ""} class="flex flex-col items-center justify-center gap-gutter-xs ${id === active ? "text-light-primary" : "text-light-on-surface-muted hover:text-light-primary"}">
    ${icon(ic, "text-[22px]")}<span class="font-label text-label-sm">${t}</span></a>`).join("")}</div></nav>`;
root.addEventListener("click", (e) => {
  const a = e.target.closest("[data-go]");
  if (a) { e.preventDefault(); go(a.dataset.go); }
});
const formatNik = (el) => el.addEventListener("input", () => {
  el.value = (el.value.replace(/\D/g, "").slice(0, 16).match(/.{1,4}/g) ?? []).join(" ");
});
const onlyDigits = (el) => el.addEventListener("input", () => (el.value = el.value.replace(/\D/g, "").slice(0, 6)));
const brand = (sub) => `<header class="pt-8 flex flex-col items-center text-center gap-gutter-md">
  <div class="w-16 h-16 rounded-lg bg-light-surface-card border border-light-outline-subtle shadow-[0_2px_8px_rgba(15,23,42,0.04)] flex items-center justify-center">${logo(36)}</div>
  <div class="flex flex-col gap-gutter-xs"><h1 class="font-headline text-display-lg-mobile text-light-primary">SuaraDigital</h1><p class="muted">${sub}</p></div></header>`;
const nikField = (id) => `<label class="flex flex-col gap-gutter-sm"><span class="font-label text-label-md">NIK (16 digit)</span>
  <span class="relative flex items-center">${icon("badge", "text-[20px] text-light-on-surface-muted absolute left-4 pointer-events-none")}
  <input id="${id}" required inputmode="numeric" autocomplete="off" maxlength="19" placeholder="0000 0000 0000 0000" class="field pl-11 font-mono text-mono-md tabular-nums"></span></label>`;

async function loadSession() {
  state.session = await api("GET", "/api/session");
  state.session.offset = state.session.election.now - Date.now(); // pakai jam server
}
async function enter(token, next) {
  sessionStorage.setItem(TOKEN, token);
  await loadSession();
  state.kyc = state.ocr = null;
  go(next, { replace: true });
}

// ---------- Layar ----------
const screens = {
  masuk({ message } = {}) {
    root.innerHTML = `<div class="screen px-page-margin py-section gap-section">
      ${brand("Verifikasi pemilih dan surat suara digital terenkripsi.")}
      <main class="flex flex-col gap-gutter-lg">
        <section class="card flex flex-col gap-gutter-xl">
          <div class="flex flex-col gap-gutter-xs"><h2 class="font-headline text-headline-md">Verifikasi identitas</h2>
          <p class="muted">Isi data sesuai e-KTP dan Kartu Keluarga. Tidak perlu akun.</p></div>
          <form id="form" class="flex flex-col gap-gutter-lg" novalidate>
            ${nikField("nik")}
            <div class="flex flex-col gap-gutter-sm">
              <fieldset class="flex gap-gutter-lg font-body text-body-md"><legend class="font-label text-label-md mb-gutter-sm">Data pencocokan</legend>
                <label class="inline-flex items-center gap-gutter-sm min-h-[32px]"><input type="radio" name="by" value="kk" checked class="text-light-primary focus:ring-light-primary"> Nomor KK</label>
                <label class="inline-flex items-center gap-gutter-sm min-h-[32px]"><input type="radio" name="by" value="tgl" class="text-light-primary focus:ring-light-primary"> Tanggal lahir</label></fieldset>
              <input id="kk" aria-label="Nomor KK (16 digit)" inputmode="numeric" autocomplete="off" maxlength="19" placeholder="Nomor KK, 16 digit" class="field font-mono text-mono-md tabular-nums">
              <input id="tgl" aria-label="Tanggal lahir" type="date" class="field" hidden>
            </div>
            <label class="flex flex-col gap-gutter-sm"><span class="font-label text-label-md">Nomor HP atau email aktif</span>
              <input id="contact" autocomplete="off" placeholder="0812…" class="field"></label>
            ${errorBox}
            <button id="submit" class="btn-primary">${icon("verified_user")}Kirim kode OTP</button>
          </form>
          <button type="button" data-go="pin" class="link self-center">Sudah punya PIN? Masuk dengan PIN</button>
        </section>
        <details class="card !p-gutter-lg"><summary class="font-headline text-label-lg text-light-primary cursor-pointer">Data contoh untuk prototipe</summary>
          <p class="muted pt-gutter-sm">Pilih satu pemilih fiktif untuk mengisi formulir.</p><div id="demo" class="flex flex-col pt-gutter-sm"></div></details>
      </main>
      <footer class="flex items-center justify-center gap-gutter-xs text-light-on-surface-muted">${icon("lock", "text-[16px] text-accent")}<span class="font-label text-label-sm">Surat suara dienkripsi di perangkat Anda</span></footer></div>`;
    showError($("#err"), message);
    formatNik($("#nik"));
    formatNik($("#kk"));
    const by = () => $("[name=by]:checked").value;
    const syncBy = () => { $("#kk").hidden = by() !== "kk"; $("#tgl").hidden = by() !== "tgl"; };
    root.querySelectorAll("[name=by]").forEach((r) => r.addEventListener("change", syncBy));
    on("#form", "submit", (e) => {
      e.preventDefault();
      busy($("#submit"), $("#err"), async () => {
        const k = await api("POST", "/api/auth/kyc/start", {
          nik: $("#nik").value, contact: $("#contact").value,
          ...(by() === "kk" ? { kk: $("#kk").value } : { tgl_lahir: $("#tgl").value }),
        });
        state.kyc = { ...k, step: "otp" };
        go("otp");
      });
    });
    api("GET", "/api/demo").then((list) => {
      const box = $("#demo");
      if (!box) return;
      box.innerHTML = list.map((c, i) => `<button type="button" data-i="${i}" class="text-left py-gutter-md border-t border-light-outline-subtle hover:bg-light-surface-muted flex justify-between gap-gutter-md">
        <span class="font-headline text-label-lg">${esc(c.nama)}</span><span class="muted">${c.dapil ? esc(c.dapil) : "Tidak ada di DPT"}</span></button>`).join("");
      box.addEventListener("click", (e) => {
        const b = e.target.closest("[data-i]");
        if (!b) return;
        const c = list[b.dataset.i], sp = (s) => s.match(/.{4}/g).join(" ");
        $("#nik").value = sp(c.nik); $("#kk").value = sp(c.kk); $("#tgl").value = c.tgl_lahir; $("#contact").value = "081234567890";
        showError($("#err"));
        $("#submit").scrollIntoView({ block: "center" });
        $("#submit").focus({ preventScroll: true });
      });
    }).catch(() => {});
  },

  undangan() {
    root.innerHTML = `<div class="screen px-page-margin py-section gap-section">${brand("Simulasi terbatas untuk penguji yang diundang.")}
      <main><section class="card flex flex-col gap-gutter-lg"><div class="flex flex-col gap-gutter-xs"><h2 class="font-headline text-headline-md">Kode undangan</h2><p class="muted">Masukkan kode yang Anda terima dari panitia. Cukup sekali di perangkat ini.</p></div>
      <form id="form" class="flex flex-col gap-gutter-lg" novalidate><input id="kode" aria-label="Kode undangan" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="xxxx-xxxx-xxxx" class="field font-mono text-mono-md">
      ${errorBox}<button id="submit" class="btn-primary">Lanjutkan</button></form></section></main></div>`;
    on("#form", "submit", (e) => {
      e.preventDefault();
      busy($("#submit"), $("#err"), async () => {
        const kode = $("#kode").value.trim().toLowerCase();
        if (!/^[a-z0-9-]+$/.test(kode)) throw new Error("Masukkan kode undangan.");
        undangan.set(kode);
        await api("GET", "/api/demo");
        go("masuk", { replace: true });
      });
    });
  },

  pin() {
    root.innerHTML = `<div class="screen px-page-margin py-section gap-section">${brand("Masuk kembali untuk melihat bukti atau memilih ulang.")}
      <main><section class="card flex flex-col gap-gutter-xl"><h2 class="font-headline text-headline-md">Masuk dengan PIN</h2>
      <form id="form" class="flex flex-col gap-gutter-lg" novalidate>${nikField("nik")}
        <label class="flex flex-col gap-gutter-sm"><span class="font-label text-label-md">PIN 6 digit</span><input id="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="6" class="code-field"></label>
        ${errorBox}<button id="submit" class="btn-primary">${icon("login")}Masuk</button></form>
      <button type="button" data-go="masuk" class="link self-center">Lupa atau belum punya PIN? Verifikasi identitas</button></section></main></div>`;
    formatNik($("#nik"));
    onlyDigits($("#pin"));
    on("#form", "submit", (e) => {
      e.preventDefault();
      busy($("#submit"), $("#err"), async () => {
        const { token } = await api("POST", "/api/auth/pin-login", { nik: $("#nik").value, pin: $("#pin").value });
        await enter(token, "beranda");
      });
    });
  },

  otp() {
    const k = state.kyc;
    root.innerHTML = `<div class="screen pb-section gap-gutter-sm">${topBar("Kode OTP")}${kycSteps(1)}
      <main class="px-page-margin pt-section flex flex-col gap-gutter-lg">
        <div class="demo">${icon("sms", "text-[22px] text-light-primary mt-0.5")}<p>Mode prototipe: tidak ada SMS atau email yang dikirim. Kode Anda <strong id="demo-otp" class="font-mono text-mono-lg whitespace-nowrap"></strong></p></div>
        <section class="card flex flex-col gap-gutter-lg"><div class="flex flex-col gap-gutter-xs"><h2 class="font-headline text-headline-md">Masukkan kode 6 digit</h2>
          <p class="muted">Untuk kontak ${esc(k.contact)}. Berlaku 5 menit.</p></div>
          <form id="form" class="flex flex-col gap-gutter-lg" novalidate><input id="otp" aria-label="Kode OTP 6 digit" inputmode="numeric" autocomplete="one-time-code" maxlength="6" class="code-field">
          ${errorBox}<button id="submit" class="btn-primary">Verifikasi kode</button></form>
          <button id="resend" type="button" class="link self-center disabled:opacity-50 disabled:no-underline"></button></section></main></div>`;
    on("#back", "click", () => { state.kyc = null; go("masuk"); });
    const input = $("#otp");
    onlyDigits(input);
    k.resendAt ??= Date.now() + k.resend_after * 1000;
    const tick = () => {
      const left = Math.ceil((k.resendAt - Date.now()) / 1000), b = $("#resend");
      b.disabled = left > 0;
      b.textContent = left > 0 ? `Kirim ulang dalam ${left} detik` : "Kirim ulang kode";
    };
    const show = () => { $("#demo-otp").textContent = k.demo_otp; tick(); };
    show();
    const t = setInterval(tick, 500);
    cleanup.push(() => clearInterval(t));
    on("#resend", "click", async () => {
      try {
        Object.assign(k, await api("POST", "/api/auth/kyc/resend", { kyc_id: k.kyc_id }));
        k.resendAt = Date.now() + k.resend_after * 1000;
        input.value = "";
        showError($("#err"));
        show();
      } catch (e) { showError($("#err"), e.message); }
    });
    on("#form", "submit", (e) => {
      e.preventDefault();
      busy($("#submit"), $("#err"), async () => {
        await api("POST", "/api/auth/kyc/otp", { kyc_id: k.kyc_id, otp: input.value });
        k.step = "ktp";
        go("ktp", { replace: true });
      });
    });
  },

  ktp() {
    const k = state.kyc;
    root.innerHTML = `<div class="screen pb-section gap-gutter-sm">${topBar("Pindai e-KTP")}${kycSteps(2)}
      <main class="px-page-margin pt-section flex flex-col gap-gutter-lg">
        <div class="relative w-full aspect-[1.586] rounded-lg overflow-hidden bg-light-primary-container border-2 border-dashed border-light-primary flex items-center justify-center">
          <div id="placeholder" class="flex flex-col items-center gap-gutter-sm text-light-on-primary-container">${icon("id_card", "text-[56px]")}<span class="font-label text-label-md">Posisikan kartu di dalam bingkai</span></div>
          <video id="cam" playsinline muted class="absolute inset-0 w-full h-full object-cover" hidden></video><canvas id="shot" class="absolute inset-0 w-full h-full object-cover" hidden></canvas></div>
        <div id="result" class="flex flex-col gap-gutter-lg" aria-live="polite"></div>
        ${errorBox}
        <div id="actions" class="flex flex-col gap-gutter-md"><button id="open" type="button" class="btn-primary">${icon("photo_camera")}Buka kamera</button>
        <button id="skip" type="button" class="btn-secondary">Simulasikan tanpa kamera</button></div>
        <p class="muted">Mode prototipe: gambar tidak dibaca, tidak disimpan, dan tidak dikirim. Hasil pindai berasal dari data Dukcapil simulasi.</p></main></div>`;
    on("#back", "click", () => { state.kyc = null; go("masuk"); });
    let stop;
    cleanup.push(() => stop?.());
    const showOcr = () => {
      const o = state.ocr;
      $("#actions").innerHTML = `<button id="next" type="button" class="btn-primary">Lanjut ke verifikasi wajah</button>`;
      $("#result").innerHTML = `<section class="card flex flex-col gap-gutter-md"><h2 class="font-headline text-title-md">Data cocok</h2>
        ${[["NIK", o.nik], ["Nama", o.nama], ["Tanggal lahir", o.tgl_lahir.split("-").reverse().join("-")]].map(([a, b]) => `<div class="flex items-center justify-between gap-gutter-md border-t border-light-outline-subtle pt-gutter-md"><span class="muted">${a}</span><span class="inline-flex items-center gap-gutter-sm font-body text-body-md font-semibold">${esc(b)}${icon("check_circle", "text-[18px] text-accent")}</span></div>`).join("")}</section>`;
      on("#next", "click", () => { k.step = "wajah"; go("wajah", { replace: true }); });
    };
    const scan = (btn) => busy(btn, $("#err"), async () => {
      state.ocr = await api("POST", "/api/auth/kyc/ktp", { kyc_id: k.kyc_id });
      showOcr();
    });
    if (state.ocr) return showOcr();
    on("#skip", "click", (e) => scan(e.currentTarget));
    on("#open", "click", (e) => busy(e.currentTarget, $("#err"), async () => {
      const v = $("#cam");
      if (!stop) {
        stop = await startCamera(v, "environment");
        v.hidden = false;
        $("#open").innerHTML = `${icon("photo_camera")}Ambil gambar`;
        return;
      }
      const c = $("#shot");
      c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext("2d").drawImage(v, 0, 0);
      c.hidden = false; v.hidden = true;
      stop();
      state.ocr = await api("POST", "/api/auth/kyc/ktp", { kyc_id: k.kyc_id });
      showOcr();
    }));
  },

  wajah() {
    const k = state.kyc, LEN = 920;
    root.innerHTML = `<div class="screen pb-section gap-gutter-sm">${topBar("Verifikasi Wajah")}${kycSteps(3)}
      <main class="px-page-margin flex flex-col items-center gap-section my-auto py-section">
        <div class="relative flex items-center justify-center w-[280px] h-[340px]">
          <svg class="absolute inset-0 w-full h-full" viewBox="0 0 280 340" fill="none" aria-hidden="true"><rect x="10" y="10" width="260" height="320" rx="130" stroke="#E2E8F0" stroke-width="6"/>
          <rect id="ring" x="10" y="10" width="260" height="320" rx="130" stroke="#0D9488" stroke-width="6" stroke-linecap="round" pathLength="${LEN}" stroke-dasharray="${LEN}" stroke-dashoffset="${LEN}" style="transition:stroke-dashoffset .3s" visibility="hidden"/></svg>
          <div class="w-[244px] h-[304px] rounded-full overflow-hidden bg-light-surface-muted border border-light-outline-subtle relative flex items-center justify-center">
            ${icon("face", "text-[96px] text-light-outline")}
            <img id="sample" src="/assets/img/contoh-wajah.jpg" alt="Foto contoh" class="absolute inset-0 w-full h-full object-cover" hidden>
            <video id="cam" playsinline muted class="absolute inset-0 w-full h-full object-cover -scale-x-100" hidden></video>
            <span id="badge" hidden class="absolute bottom-4 inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-full bg-light-surface-card/95 border border-light-outline-subtle text-on-verified-container font-label text-label-md shadow-sm"><span class="w-2 h-2 rounded-full bg-accent"></span><span id="pct" class="tabular-nums"></span></span></div></div>
        <div class="flex flex-col items-center text-center gap-gutter-sm"><p id="cue" aria-live="polite" class="font-headline text-headline-md text-light-primary">Siapkan wajah Anda</p>
          <p class="muted">Posisikan wajah di dalam oval dengan cahaya merata.</p></div>
        <div class="w-full flex flex-col gap-gutter-md">${errorBox}<div id="actions" class="flex flex-col gap-gutter-md"><button id="open" type="button" class="btn-primary">${icon("photo_camera")}Mulai dengan kamera</button>
          <button id="skip" type="button" class="btn-secondary">Simulasikan tanpa kamera</button></div></div></main>
      <footer class="px-page-margin"><p class="muted text-center">Mode prototipe: wajah tidak dianalisis. Gambar kamera tetap di perangkat dan tidak disimpan.</p></footer></div>`;
    on("#back", "click", () => { state.kyc = null; state.ocr = null; go("masuk"); });
    let stop, timer;
    cleanup.push(() => { stop?.(); clearInterval(timer); });
    const run = () => {
      $("#actions").hidden = true;
      $("#badge").hidden = false;
      $("#ring").setAttribute("visibility", "visible");
      let p = 0;
      const cues = ["Kedipkan mata perlahan", "Tolehkan kepala ke kiri", "Tolehkan kepala ke kanan"];
      const paint = () => {
        $("#pct").textContent = `${p}%`;
        $("#ring").setAttribute("stroke-dashoffset", LEN * (1 - p / 100));
        const cue = p >= 100 ? "Verifikasi selesai" : cues[Math.floor(p / 34)];
        if ($("#cue").textContent !== cue) $("#cue").textContent = cue;
      };
      paint();
      timer = setInterval(async () => {
        p = Math.min(100, p + 2);
        paint();
        if (p < 100) return;
        clearInterval(timer);
        try {
          const r = await api("POST", "/api/auth/kyc/liveness", { kyc_id: k.kyc_id });
          await enter(r.token, r.has_pin ? "beranda" : "buat-pin");
        } catch (e) { if ($("#err")) showError($("#err"), e.message); }
      }, 100);
    };
    on("#skip", "click", () => { $("#sample").hidden = false; run(); });
    on("#open", "click", (e) => busy(e.currentTarget, $("#err"), async () => {
      stop = await startCamera($("#cam"), "user");
      if (!$("#cam")) return;
      $("#cam").hidden = false;
      run();
    }));
  },

  "buat-pin"() {
    const has = state.session.profile.has_pin;
    root.innerHTML = `<div class="screen pb-section">${topBar(has ? "Ganti PIN" : "Buat PIN", has)}
      <main class="px-page-margin pt-section flex flex-col gap-gutter-lg"><section class="card flex flex-col gap-gutter-lg">
        <div class="flex flex-col gap-gutter-xs"><h2 class="font-headline text-headline-md">PIN 6 digit (opsional)</h2><p class="muted">Dengan PIN, Anda bisa masuk lagi untuk melihat bukti atau memilih ulang tanpa memindai e-KTP.</p></div>
        <form id="form" class="flex flex-col gap-gutter-lg" novalidate>
          <label class="flex flex-col gap-gutter-sm"><span class="font-label text-label-md">PIN baru</span><input id="p1" type="password" inputmode="numeric" autocomplete="new-password" maxlength="6" class="code-field"></label>
          <label class="flex flex-col gap-gutter-sm"><span class="font-label text-label-md">Ulangi PIN</span><input id="p2" type="password" inputmode="numeric" autocomplete="new-password" maxlength="6" class="code-field"></label>
          ${errorBox}<button id="submit" class="btn-primary">Simpan PIN</button></form>
        <button type="button" data-go="beranda" class="btn-secondary">${has ? "Batal" : "Lewati"}</button></section></main></div>`;
    on("#back", "click", () => go("beranda"));
    onlyDigits($("#p1")); onlyDigits($("#p2"));
    on("#form", "submit", (e) => {
      e.preventDefault();
      busy($("#submit"), $("#err"), async () => {
        if ($("#p1").value !== $("#p2").value) throw new Error("Kedua PIN tidak sama.");
        await api("POST", "/api/auth/pin", { pin: $("#p1").value });
        state.session.profile.has_pin = true;
        go("beranda", { replace: true });
      });
    });
  },

  beranda({ message } = {}) {
    state.choice = state.ballot = null;
    const { profile: p, election: e, receipt: r } = state.session;
    const open = e.state === "dibuka";
    root.innerHTML = `<div class="screen">
      <header class="px-page-margin pt-gutter-xl pb-gutter-md flex items-center justify-between"><div class="flex items-center gap-gutter-sm">${logo(28)}<h1 class="font-headline text-title-lg text-light-primary">SuaraDigital</h1></div>
        <div class="flex items-center gap-gutter-sm">${tombolSegarkan}<button id="logout" type="button" class="inline-flex items-center gap-gutter-xs px-gutter-md min-h-[36px] rounded-full bg-light-surface-card border border-light-outline-subtle font-label text-label-sm text-light-on-surface-muted hover:bg-light-surface-muted">${icon("logout", "text-[16px]")}Keluar</button></div></header>
      <main class="flex-1 px-page-margin pb-24 flex flex-col gap-section">
        <article class="card flex flex-col gap-gutter-lg"><header class="flex items-start justify-between gap-gutter-md"><div class="flex flex-col gap-gutter-xs"><span class="font-label text-label-md text-light-on-surface-muted">Kartu Pemilih Digital</span>
          <p class="font-mono text-mono-lg text-light-primary tabular-nums">${esc(p.nik)}</p><p class="font-body text-body-md">${esc(p.nama)}</p></div>
          <span class="w-10 h-10 rounded-md bg-light-primary-container text-light-on-primary-container flex items-center justify-center shrink-0">${icon("shield")}</span></header>
          <div class="pt-gutter-md border-t border-light-outline-subtle flex items-center justify-between gap-gutter-sm"><span class="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-xs rounded-full bg-verified-container text-on-verified-container font-label text-label-md">${icon("check_circle", "text-[16px]")}Terverifikasi • ${r.voted ? "Sudah memilih" : "Belum memilih"}</span>
          <span class="font-label text-label-sm text-light-on-surface-muted">${esc(p.dapil_name)}</span></div></article>
        <section class="flex flex-col gap-gutter-md"><div class="flex items-center justify-between"><h2 class="font-headline text-title-md">Pemilihan aktif</h2>
          <span class="inline-flex items-center gap-gutter-xs font-label text-label-sm ${open ? "text-on-verified-container" : "text-light-on-surface-muted"}"><span class="w-2 h-2 rounded-full ${open ? "bg-accent" : "bg-light-outline"}"></span>${{ dibuka: "Dibuka", ditutup: "Ditutup", dihitung: "Selesai dihitung" }[e.state]}</span></div>
          <article class="card flex flex-col gap-gutter-lg"><header class="flex flex-col gap-gutter-xs"><h3 class="font-headline text-headline-md">${esc(e.name)}</h3>
            <p class="muted">${open ? "Pilih satu kandidat. Surat suara dienkripsi di perangkat ini sebelum dikirim." : e.state === "ditutup" ? "Pemungutan suara telah ditutup. Hasil menunggu penghitungan panitia." : "Hasil dan bukti audit sudah dipublikasikan."}</p></header>
            ${open ? `<div class="bg-light-surface-muted border border-light-outline-subtle rounded-md px-gutter-lg py-gutter-md flex items-center justify-between gap-gutter-sm"><span class="flex items-center gap-gutter-sm text-light-on-surface-muted font-label text-label-md">${icon("schedule", "text-[18px]")}Ditutup dalam</span><span id="timer" class="font-mono text-mono-md text-light-primary tabular-nums text-right"></span></div>` : ""}
            ${errorBox}
            ${open ? `<button id="vote" type="button" class="btn-primary">${r.voted ? "Pilih ulang" : "Mulai memilih"}</button>` : ""}
            ${r.tracking_hash ? `<button id="receipt" type="button" class="btn-secondary">${icon("qr_code_2")}Lihat bukti QR</button>` : ""}
            ${e.state === "dihitung" ? `<button type="button" data-go="hasil" class="btn-primary">Lihat hasil pemilu</button>` : ""}
            ${r.voted && !r.tracking_hash ? `<p class="muted">Tautan antara identitas dan surat suara Anda sudah dihapus. Gunakan kode pelacakan yang Anda simpan untuk memeriksanya di Verifier App.</p>` : ""}</article></section>
        <button type="button" data-go="buat-pin" class="link self-center">${p.has_pin ? "Ganti PIN" : "Buat PIN untuk masuk lagi"}</button></main>${navBar("beranda")}</div>`;
    showError($("#err"), message);
    if (open) {
      const tick = () => {
        const s = Math.max(0, Math.floor((Date.parse(e.closes_at) - Date.now() - state.session.offset) / 1000));
        const two = (n) => String(n).padStart(2, "0"), d = Math.floor(s / 86400);
        $("#timer").textContent = `${d ? d + " hari " : ""}${two(Math.floor((s % 86400) / 3600))}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
        if (!s) { clearInterval(t); refresh(); }
      };
      const t = setInterval(tick, 1000);
      cleanup.push(() => clearInterval(t));
      tick();
    }
    muatUlang = () => loadSession().then(() => { if (current === "beranda") go("beranda", { replace: true }); });
    const refresh = () => loadSession().then(() => { if (current === "beranda") go("beranda", { replace: true }); }).catch(() => {});
    on("#logout", "click", async () => { await api("POST", "/api/auth/logout").catch(() => {}); signOut(); go("masuk", { replace: true }); });
    on("#receipt", "click", () => { state.receipt = { hash: r.tracking_hash, isNew: false }; go("bukti"); });
    on("#vote", "click", (ev) => busy(ev.currentTarget, $("#err"), async () => {
      try { state.ballot = await api("GET", "/api/ballot"); }
      catch (err) { if (err.status === 403) refresh(); throw err; }
      if (state.ballot.election_id !== e.election_id) await loadSession(); // panitia baru saja memulai pemilu lain
      go("surat-suara");
    }));
  },

  "surat-suara"() {
    const b = state.ballot;
    root.innerHTML = `<div class="screen">${ballotHeader("Surat Suara Resmi", 0)}
      <main class="flex-1 px-page-margin pt-gutter-xl pb-28 flex flex-col gap-gutter-lg"><div class="flex flex-col gap-gutter-xs"><h2 id="title" class="font-headline text-headline-md">${esc(state.session.election.name)}</h2><p class="muted">${esc(b.name)}. Pilih satu kandidat, lalu tinjau pilihan Anda. Semua kandidat dan partai fiktif.</p></div>
      <div role="radiogroup" aria-labelledby="title" class="flex flex-col gap-gutter-md">${b.candidates.map((c) => `
        <label class="group card !p-gutter-lg flex items-center justify-between gap-gutter-md cursor-pointer hover:border-light-outline has-[:checked]:border-accent has-[:checked]:ring-1 has-[:checked]:ring-accent has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-light-primary">
          <span class="flex items-center gap-gutter-md"><span class="num bg-light-surface-muted text-light-primary group-has-[:checked]:bg-light-primary group-has-[:checked]:text-light-on-primary">${esc(c.number)}</span>${photo(c, "w-14 h-14")}
          <span class="flex flex-col gap-gutter-xs"><span class="font-headline text-title-md">${esc(c.name)}</span><span class="muted">${esc(c.party)}</span></span></span>
          <input type="radio" name="kandidat" value="${esc(c.id)}" class="w-7 h-7 border-2 border-light-outline text-accent focus:ring-0 focus:ring-offset-0 shrink-0"></label>`).join("")}</div></main>
      <footer class="bar"><div class="max-w-md mx-auto"><button id="next" type="button" class="btn-primary">Tinjau pilihan</button></div></footer></div>`;
    const sync = () => {
      state.choice = $("[name=kandidat]:checked")?.value ?? null;
      $("#next").disabled = !state.choice;
    };
    const prev = [...root.querySelectorAll("[name=kandidat]")].find((r) => r.value === state.choice);
    if (prev) prev.checked = true;
    sync();
    root.querySelectorAll("[name=kandidat]").forEach((r) => r.addEventListener("change", sync));
    on("#back", "click", () => go("beranda"));
    on("#next", "click", () => go("tinjau"));
  },

  tinjau({ message } = {}) {
    const c = state.ballot.candidates.find((x) => x.id === state.choice);
    root.innerHTML = `<div class="screen">${ballotHeader("Tinjau &amp; Enkripsi", 1)}
      <main class="flex-1 px-page-margin pt-gutter-xl pb-28 flex flex-col gap-section"><div class="flex flex-col gap-gutter-xs"><h2 class="font-headline text-headline-md">Konfirmasi pilihan Anda</h2><p class="muted">Pastikan pilihan sudah benar sebelum surat suara disegel.</p></div>
      ${errorBox}
      <article class="card flex flex-col gap-gutter-lg"><header class="flex items-center justify-between"><span class="font-label text-label-md text-light-on-surface-muted">Kandidat terpilih</span><button type="button" data-go="surat-suara" class="link !py-0">Ubah</button></header>
        <div class="flex items-center gap-gutter-md pt-gutter-lg border-t border-light-outline-subtle"><span class="num bg-light-primary text-light-on-primary">${esc(c.number)}</span>${photo(c, "w-16 h-16")}
        <div class="flex flex-col gap-gutter-xs"><h3 class="font-headline text-title-lg">${esc(c.name)}</h3><p class="muted">${esc(c.party)}</p></div></div></article>
      <aside class="note bg-info-container text-on-info-container">${icon("lock", "text-[22px] text-light-primary mt-0.5")}<div class="flex flex-col gap-gutter-xs"><h3 class="font-headline text-label-lg">Dienkripsi di perangkat Anda</h3>
        <p>Pilihan disegel sebelum meninggalkan perangkat ini. Server hanya menerima surat suara terenkripsi beserta bukti bahwa isinya sah.</p></div></aside></main>
      <footer class="bar"><div class="max-w-md mx-auto"><button id="send" type="button" class="btn-primary">${icon("lock")}Enkripsi &amp; kirim suara</button></div></footer></div>`;
    showError($("#err"), message);
    on("#back", "click", () => go("surat-suara"));
    on("#send", "click", () => go("enkripsi"));
  },

  enkripsi() {
    const steps = [["encrypt", "Mengenkripsi pilihan (ElGamal)"], ["proof", "Membuat bukti validitas (ZKP)"], ["hash", "Menghitung sidik jari surat suara"], ["sign", "Menandatangani amplop luar"], ["send", "Mengirim amplop ganda"]];
    root.innerHTML = `<div class="screen">${ballotHeader("Menyegel Suara", 2, false)}
      <main class="px-page-margin pt-section flex flex-col gap-section"><div class="flex flex-col gap-gutter-xs"><h2 class="font-headline text-headline-md">Surat suara sedang disegel</h2><p class="muted">Jangan tutup halaman ini. Biasanya selesai dalam beberapa detik.</p></div>
      <ul class="card flex flex-col gap-gutter-lg" aria-live="polite">${steps.map(([id, t]) => `<li id="s-${id}" class="flex items-center gap-gutter-md font-body text-body-md text-light-on-surface-muted"><span class="ic inline-flex">${icon("radio_button_unchecked", "text-[22px]")}</span>${t}</li>`).join("")}</ul></main></div>`;
    const mark = (id) => {
      const n = steps.findIndex((s) => s[0] === id);
      steps.forEach(([sid], i) => {
        const li = $("#s-" + sid);
        if (!li) return;
        li.classList.toggle("text-light-on-surface-muted", i > n);
        li.querySelector(".ic").innerHTML = i < n ? icon("check_circle", "text-[22px] text-accent") : i === n ? icon("progress_activity", "text-[22px] text-light-primary animate-spin") : icon("radio_button_unchecked", "text-[22px]");
      });
    };
    submitBallot(mark).then((hash) => {
      state.choice = state.ballot = null; // pilihan mentah dibuang dari memori
      state.receipt = { hash, isNew: true };
      state.session.receipt = { voted: true, tracking_hash: hash, tracking_code: trackingCode(hash) };
      go("bukti", { replace: true });
    }).catch(async (e) => {
      if (e.code === "berganti") { await loadSession().catch(() => {}); if (state.session) go("beranda", { replace: true, message: e.message }); return; }
      if (state.session) go("tinjau", { replace: true, message: e.message });
    });
  },

  bukti() {
    const { hash, isNew } = state.receipt, code = trackingCode(hash);
    const qr = qrcode(0, "M");
    qr.addData(`${verifierUrl}#${hash}`);
    qr.make();
    root.innerHTML = `<div class="screen px-page-margin py-section gap-gutter-lg justify-between">
      <header class="pt-gutter-md flex flex-col items-center text-center gap-gutter-md"><div class="w-16 h-16 rounded-full bg-verified-container flex items-center justify-center">${icon("check_circle", "text-[36px] text-accent")}</div>
        <div class="flex flex-col gap-gutter-xs"><h1 class="font-headline text-headline-lg">${isNew ? "Suara Tercatat" : "Bukti Suara"}</h1><p class="muted">Surat suara terenkripsi Anda tercatat di papan pengumuman publik.</p></div></header>
      <main class="flex flex-col gap-gutter-lg"><article class="card flex flex-col items-center gap-gutter-lg">
        <div role="img" aria-label="Kode QR untuk ${code}" class="p-gutter-sm bg-white border border-light-outline-subtle rounded-md [&>svg]:w-[200px] [&>svg]:h-[200px]">${qr.createSvgTag({ cellSize: 4, margin: 8, scalable: true }).replaceAll("black", "#1E3A5F")}</div>
        <div class="w-full flex flex-col gap-gutter-sm"><span class="font-label text-label-md text-light-on-surface-muted text-center">Kode pelacakan</span>
          <div class="bg-light-surface-muted border border-light-outline-subtle rounded-md px-gutter-lg py-gutter-md flex items-center justify-between gap-gutter-sm"><span class="font-mono text-mono-lg text-light-primary tabular-nums">${code}</span>
          <button id="copy" type="button" class="inline-flex items-center gap-gutter-xs px-gutter-md min-h-[36px] rounded bg-light-surface-card border border-light-outline text-light-primary font-label text-label-md">${icon("content_copy", "text-[16px]")}<span id="copy-label" aria-live="polite">Salin</span></button></div></div>
        ${errorBox}
        <button id="save" type="button" class="btn-secondary">${icon("image")}<span id="save-label" aria-live="polite">Simpan gambar QR</span></button>
        <a href="/verifier/#${hash}" target="_blank" rel="noopener" class="link !py-0">Periksa di Verifier App</a></article>
        <aside class="note bg-light-surface-card">${icon("info", "text-[20px] text-light-primary mt-0.5")}<p class="muted">Simpan kode ini. Selama pemilihan masih dibuka Anda boleh memilih ulang, dan hanya suara terakhir yang dihitung.</p></aside></main>
      <footer><button type="button" data-go="beranda" class="btn-secondary">Kembali ke beranda</button></footer></div>`;
    on("#save", "click", (e) => busy(e.currentTarget, $("#err"), async () => {
      await saveImage(qrImage(qr, code), `suaradigital-${code}.png`);
      if ($("#save-label")) $("#save-label").textContent = native ? "Tersimpan di galeri" : "Gambar diunduh";
    }));
    on("#copy", "click", async () => {
      let ok = true;
      try { await navigator.clipboard.writeText(code); } catch { ok = false; }
      const l = $("#copy-label");
      if (l) l.textContent = ok ? "Tersalin" : "Gagal";
      setTimeout(() => { if ($("#copy-label")) $("#copy-label").textContent = "Salin"; }, 1800);
    });
  },

  async petisi({ tab = "berjalan" } = {}) {
    root.innerHTML = `<div class="screen"><header class="px-page-margin pt-gutter-xl pb-gutter-lg flex items-center justify-between gap-gutter-md"><h1 class="font-headline text-headline-lg">Petisi</h1>
        <div class="flex items-center gap-gutter-sm">${tombolSegarkan}<button type="button" data-go="petisi-buat" class="btn-primary !w-auto">${icon("add")}Buat petisi</button></div></header>
      <main class="px-page-margin pb-24 flex flex-col gap-gutter-lg">
        <div role="group" aria-label="Pilih daftar" class="grid grid-cols-3 gap-gutter-xs p-gutter-xs rounded-md bg-light-surface-muted">${[["berjalan", "Berjalan"], ["selesai", "Selesai"], ["saya", "Milik saya"]].map(([id, t]) => `<button type="button" data-tab="${id}" class="min-h-[40px] rounded font-headline text-label-md aria-pressed:bg-light-surface-card aria-pressed:text-light-primary aria-pressed:shadow-sm text-light-on-surface-muted"><span>${t}</span></button>`).join("")}</div>
        ${errorBox}<div id="daftar" class="flex flex-col gap-gutter-md" aria-live="polite"><p class="muted">Memuat…</p></div></main>${navBar("petisi")}</div>`;
    let data = null;
    const gambar = () => {
      root.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.tab === tab));
      if (!data) return;
      const list = { berjalan: data.berjalan, selesai: data.selesai, saya: data.milik_saya }[tab];
      $("#daftar").innerHTML = list.map((p, i) => `<button type="button" data-i="${i}" class="card !p-gutter-lg text-left flex flex-col gap-gutter-sm hover:border-light-outline">
          ${tab === "berjalan" ? "" : lencana(p.status)}<span class="font-headline text-title-md break-words w-full">${esc(p.judul)}</span>
          <span class="muted break-words w-full">Kepada ${esc(p.tujuan)}</span>
          <span class="inline-flex items-center gap-gutter-xs font-label text-label-md text-on-verified-container">${icon("thumb_up", "text-[16px]")}${p.dukungan} dukungan${p.didukung && !p.milik_saya ? ", termasuk Anda" : ""}</span>${p.diputuskan ? `<span class="muted">Ditutup ${tanggal(p.diputuskan)}</span>` : ""}</button>`).join("")
        || `<p class="muted py-section text-center">${{ berjalan: "Belum ada petisi yang berjalan.", selesai: "Belum ada petisi yang diputuskan dalam 30 hari terakhir.", saya: "Anda belum membuat petisi." }[tab]}</p>`;
      root.querySelectorAll("[data-i]").forEach((b) => b.addEventListener("click", () => { state.petisi = list[b.dataset.i]; go("petisi-rinci", { tab }); }));
    };
    root.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { tab = b.dataset.tab; gambar(); }));
    gambar();
    muatUlang = async () => { const d = await api("GET", "/api/petisi"); if (current === "petisi") { data = d; gambar(); } };
    try { await muatUlang(); }
    catch (e) { if (current === "petisi") { $("#daftar").innerHTML = ""; showError($("#err"), e.message); } }
  },

  "petisi-rinci"({ tab } = {}) {
    const p = state.petisi;
    tab ??= p.milik_saya ? "saya" : p.diputuskan ? "selesai" : "berjalan";
    root.innerHTML = `<div class="screen pb-section">${topBar("Rincian Petisi", true, true)}<main class="px-page-margin pt-section flex flex-col gap-gutter-lg">
      <article class="card flex flex-col gap-gutter-lg">${lencana(p.status)}<div class="flex flex-col gap-gutter-xs"><h2 class="font-headline text-headline-md break-words">${esc(p.judul)}</h2>
        <p class="muted break-words">Kepada ${esc(p.tujuan)}</p><p class="muted">Oleh ${esc(p.pembuat)}, ${tanggal(p.dibuat)}</p></div>
        ${p.status === "ditolak" ? `<p class="error break-words"><strong>Alasan panitia:</strong> ${esc(p.alasan)}</p>` : ""}
        <p class="font-body text-body-lg whitespace-pre-line break-words">${esc(p.isi)}</p>
        ${p.lampiran ? `<div id="lampiran" class="flex flex-col gap-gutter-sm">${p.lampiran.tipe === "application/pdf" ? (p.terlihat ? `<a href="/berkas/${esc(p.id)}" class="btn-secondary">${icon("attach_file")}<span class="truncate">${esc(p.lampiran.nama)}</span></a>` : `<p class="muted flex items-center gap-gutter-sm">${icon("attach_file")}${esc(p.lampiran.nama)}</p>`) : `<p class="muted">Memuat lampiran…</p>`}</div>` : ""}
      </article>
      <p class="flex items-center justify-center gap-gutter-sm font-headline text-title-md">${icon("thumb_up", "text-[20px] text-accent")}<span id="jumlah" aria-live="polite">${p.dukungan} dukungan</span></p>
      ${p.diputuskan ? `<p class="muted text-center">Petisi ditutup pada ${tanggal(p.diputuskan)} dan tidak menerima dukungan lagi. ${p.terlihat ? `Ditampilkan sampai ${tanggal(p.tampil_sampai)}.` : "Sekarang hanya terlihat oleh Anda."}</p>` : ""}
      ${errorBox}
      ${p.status === "menunggu" && !p.milik_saya ? `<button id="dukung" type="button"></button>` : ""}
            ${p.status === "menunggu" && p.milik_saya ? `<p class="muted">Sebagai pembuat, dukungan Anda sudah terhitung. Pemilih lain bisa mendukung sampai panitia memutuskan.</p><button id="batal" type="button" class="btn-secondary">Batalkan petisi</button>` : ""}</main></div>`;
    on("#back", "click", () => go("petisi", { tab }));
    muatUlang = async () => {
      const d = await api("GET", "/api/petisi");
      if (state.petisi !== p || current !== "petisi-rinci") return;
      const baru = [...d.berjalan, ...d.selesai, ...d.milik_saya].find((x) => x.id === p.id);
      if (!baru) return go("petisi", { tab, replace: true }); // dibatalkan atau masa tampilnya habis
      state.petisi = baru;
      go("petisi-rinci", { tab, replace: true });
    };
    const tombol = () => {
      const b = $("#dukung");
      if (!b) return;
      b.className = p.didukung ? "btn-secondary" : "btn-primary";
      b.innerHTML = p.didukung ? "Tarik dukungan" : `${icon("thumb_up")}Dukung petisi`;
      $("#jumlah").textContent = `${p.dukungan} dukungan`;
    };
    tombol();
    on("#dukung", "click", (e) => busy(e.currentTarget, $("#err"), async () => {
      Object.assign(p, await api("POST", "/api/petisi/dukung", { id: p.id, dukung: !p.didukung }));
      tombol();
    }));
    let yakin = false;
    on("#batal", "click", (e) => {
      if (!yakin) { yakin = true; e.currentTarget.textContent = "Tekan sekali lagi untuk menghapus"; return; }
      busy(e.currentTarget, $("#err"), async () => { await api("POST", "/api/petisi/batal", { id: p.id }); go("petisi", { tab: "saya", replace: true }); });
    });
    if (p.lampiran && p.lampiran.tipe !== "application/pdf") {
      let url;
      cleanup.push(() => url && URL.revokeObjectURL(url));
      api("GET", `/api/petisi/lampiran?id=${encodeURIComponent(p.id)}`).then((l) => {
        if (state.petisi !== p || !$("#lampiran")) return;
        url = URL.createObjectURL(blobDari(l));
        $("#lampiran").innerHTML = `<img src="${url}" alt="Lampiran petisi" class="w-full rounded-md border border-light-outline-subtle">`;
      }).catch((e) => { if ($("#lampiran")) $("#lampiran").innerHTML = `<p class="muted">${esc(e.message)}</p>`; });
    }
  },

  "petisi-buat"() {
    const isian = (id, label, bantu, el) => `<label class="flex flex-col gap-gutter-sm"><span class="font-label text-label-md">${label}</span>${el}<span class="font-body text-label-sm text-light-on-surface-muted" id="${id}-b">${bantu}</span></label>`;
    root.innerHTML = `<div class="screen pb-section">${topBar("Buat Petisi")}<main class="px-page-margin pt-section flex flex-col gap-gutter-lg">
      <form id="form" class="card flex flex-col gap-gutter-xl" novalidate>
        ${isian("judul", "Judul", "10 sampai 100 karakter", `<input id="judul" maxlength="100" autocomplete="off" class="field">`)}
        ${isian("tujuan", "Ditujukan kepada", "Misalnya: Wali Kota, Dinas Perhubungan", `<input id="tujuan" maxlength="100" autocomplete="off" class="field">`)}
        ${isian("isi", "Isi petisi", "50 sampai 3.000 karakter", `<textarea id="isi" rows="8" maxlength="3000" class="field"></textarea>`)}
        <div class="flex flex-col gap-gutter-sm"><span class="font-label text-label-md">Lampiran (opsional)</span>
          <label class="btn-secondary cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-offset-2">${icon("attach_file")}<span id="nama-berkas" class="truncate">Pilih foto atau PDF</span><input id="berkas" type="file" accept="image/jpeg,image/png,application/pdf" class="sr-only"></label>
          <button id="hapus" type="button" class="link self-start" hidden>Hapus lampiran</button><span class="font-body text-label-sm text-light-on-surface-muted">JPG, PNG, atau PDF, maksimal 2 MB. Data lokasi pada foto dihapus otomatis.</span></div>
        <p class="muted">Nama Anda, ${esc(state.session.profile.nama)}, tampil sebagai pembuat. Petisi langsung terlihat oleh pemilih lain dan bisa didukung sampai panitia memutuskan. Setelah itu petisi ditutup dan tetap tampil 30 hari.</p>
        ${errorBox}<button id="submit" class="btn-primary">Kirim petisi</button></form></main></div>`;
    on("#back", "click", () => go("petisi"));
    let lampiran = null;
    const pasang = (l) => { lampiran = l; $("#nama-berkas").textContent = l?.nama ?? "Pilih foto atau PDF"; $("#hapus").hidden = !l; };
    on("#hapus", "click", () => pasang(null));
    on("#isi", "input", (e) => { const n = e.target.value.trim().length; $("#isi-b").textContent = n < 50 ? `${n} karakter, minimal 50` : `${n} dari 3.000 karakter`; });
    on("#berkas", "change", async (e) => {
      const f = e.target.files[0];
      e.target.value = "";
      if (!f) return;
      showError($("#err"));
      try { const l = await siapkanLampiran(f); if (current === "petisi-buat") pasang(l); }
      catch (err) { showError($("#err"), err.message); }
    });
    on("#form", "submit", (e) => {
      e.preventDefault();
      busy($("#submit"), $("#err"), async () => {
        await api("POST", "/api/petisi", { judul: $("#judul").value, tujuan: $("#tujuan").value, isi: $("#isi").value, lampiran });
        go("petisi", { tab: "saya", replace: true });
      });
    });
  },

  async hasil() {
    root.innerHTML = `<div class="screen pb-section">${topBar("Hasil Pemilu", true, true)}<main id="hasil" class="px-page-margin pt-section flex flex-col gap-gutter-lg"><p class="muted">Memuat…</p></main></div>`;
    on("#back", "click", () => go(state.session ? "beranda" : "masuk"));
    muatUlang = async () => {
      const h = await api("GET", "/api/hasil");
      if (current !== "hasil") return;
      $("#hasil").innerHTML = h.state === "dihitung"
        ? `${hasilView(h)}<a href="/verifier/#hasil" target="_blank" rel="noopener" class="btn-secondary">Audit ulang di Verifier</a>`
        : `<p class="muted">Hasil belum tersedia. Pemungutan suara ${h.state === "dibuka" ? "masih berlangsung" : "sudah ditutup dan menunggu penghitungan"}.</p>`;
    };
    try { await muatUlang(); } catch (e) { if (current === "hasil") $("#hasil").innerHTML = `<p class="error" role="alert">${esc(e.message)}</p>`; }
  },

  bantuan() {
    const qa = [
      ["Apakah pilihan saya bisa dilihat server?", "Tidak. Pilihan dienkripsi di perangkat Anda. Yang dibuka saat penghitungan hanya jumlah akhir per kandidat, dan itu memerlukan minimal 3 dari 5 pemegang kunci."],
      ["Bagaimana cara memilih ulang?", "Masuk kembali, lalu tekan “Pilih ulang” sebelum pemilihan ditutup. Suara lama digantikan oleh yang baru."],
      ["Bagaimana memastikan suara saya tercatat?", "Buka Verifier App, sebaiknya di perangkat lain, lalu pindai kode QR atau ketik kode pelacakan. Kode ini tidak menunjukkan kandidat yang Anda pilih."],
      ["Saya lupa PIN.", "Ulangi verifikasi identitas dari halaman awal, lalu ganti PIN lewat beranda."],
      ["Apa yang masih berupa simulasi?", "Pengiriman OTP, pembacaan e-KTP, pencocokan wajah, serta data Dukcapil dan DPT. Enkripsi, ZKP, dan penghitungan berjalan sungguhan, tetapi belum diaudit untuk pemilu nyata."],
    ];
    root.innerHTML = `<div class="screen"><header class="px-page-margin pt-gutter-xl pb-gutter-lg"><h1 class="font-headline text-headline-lg">Bantuan</h1></header>
      <main class="px-page-margin pb-24 flex flex-col gap-gutter-md">${qa.map(([q, a]) => `<details class="card !p-gutter-lg"><summary class="font-headline text-label-lg cursor-pointer">${q}</summary><p class="muted pt-gutter-sm">${a}</p></details>`).join("")}</main>${navBar("bantuan")}</div>`;
  },
};

/** Foto digambar ulang: ukurannya mengecil dan metadata (termasuk lokasi) hilang. PDF dikirim apa adanya. */
async function siapkanLampiran(f) {
  let blob = f;
  if (f.type !== "application/pdf") {
    const img = await createImageBitmap(f).catch(() => { throw new Error("Berkas harus berupa JPG, PNG, atau PDF."); });
    const k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = Object.assign(document.createElement("canvas"), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    const x = c.getContext("2d");
    x.fillStyle = "#fff";
    x.fillRect(0, 0, c.width, c.height);
    x.drawImage(img, 0, 0, c.width, c.height);
    blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
  }
  if (blob.size > 2 * 1024 * 1024) throw new Error("Lampiran maksimal 2 MB.");
  const url = await new Promise((r) => { const b = new FileReader(); b.onload = () => r(b.result); b.readAsDataURL(blob); });
  return { nama: f.name, data: url.split(",")[1] };
}

/** Gambar QR dengan tepi putih dan kode pelacakan di bawahnya. */
function qrImage(qr, code) {
  const n = qr.getModuleCount(), cell = 14, edge = cell * 4, size = n * cell + edge * 2;
  const c = Object.assign(document.createElement("canvas"), { width: size, height: size + 40 }), x = c.getContext("2d");
  x.fillStyle = "#fff";
  x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = "#1E3A5F";
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (qr.isDark(r, k)) x.fillRect(edge + k * cell, edge + r * cell, cell, cell);
  x.font = '600 32px "Source Code Pro", monospace';
  x.textAlign = "center";
  x.fillText(code, size / 2, size + 12);
  return c;
}

/** Enkripsi, bungkus amplop ganda, kirim, dan cocokkan hash dari server. */
async function submitBallot(mark) {
  const b = state.ballot;
  const inner = await new Promise((resolve, reject) => {
    const w = new Worker("worker.js", { type: "module" });
    const done = (f, v) => { w.terminate(); f(v); };
    w.onmessage = ({ data }) => data.step ? mark(data.step) : data.inner ? done(resolve, data.inner) : done(reject, new Error(data.error));
    w.onerror = () => done(reject, new Error("Enkripsi gagal di perangkat ini. Suara belum dikirim."));
    w.postMessage({ electionId: b.election_id, dapilId: b.dapil_id, candidateIds: b.candidates.map((c) => c.id), choice: state.choice, publicKey: b.public_key });
  });
  mark("sign");
  const alg = { name: "ECDSA", namedCurve: "P-256" };
  const keys = await crypto.subtle.generateKey(alg, false, ["sign", "verify"]);
  const { key_id } = await api("POST", "/api/auth/signing-key", { jwk: await crypto.subtle.exportKey("jwk", keys.publicKey) });
  const timestamp = new Date().toISOString();
  const signed = { election_id: b.election_id, dapil_id: b.dapil_id, timestamp, tracking_hash: inner.tracking_hash };
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, new TextEncoder().encode(canonical(signed)));
  mark("send");
  const res = await api("POST", "/api/collector/ballots", {
    amplop_luar: { session_token: sessionStorage.getItem(TOKEN), key_id, dapil_id: b.dapil_id, timestamp, voter_signature: toHex(new Uint8Array(sig)), amplop_dalam: inner },
  });
  if (res.tracking_hash !== inner.tracking_hash) throw new Error("Kode dari server tidak cocok dengan surat suara Anda. Jangan percayai bukti ini dan coba lagi.");
  return inner.tracking_hash;
}

// Tombol kembali Android. Mengembalikan false bila aplikasi boleh ditinggalkan.
window.onNativeBack = () => {
  if (current === "enkripsi") return true;
  if (["masuk", "undangan", "beranda"].includes(current)) return false;
  const back = $("#back");
  back ? back.click() : go(state.session ? "beranda" : "masuk");
  return true;
};
// Kembali dari aplikasi lain: data di layar mungkin sudah berubah.
window.onAppResume = async () => {
  if (state.session || current === "hasil") await muatUlang?.().catch(() => {});
};
if (!native) document.addEventListener("visibilitychange", () => document.hidden || window.onAppResume());

// ---------- Mulai ----------
if (sessionStorage.getItem(TOKEN)) await loadSession().catch(() => {});
go(location.hash.slice(1) || "masuk", { replace: true });
