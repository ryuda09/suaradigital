// Halaman hasil publik: tanpa login, memperbarui diri sampai hasil diumumkan.
import { esc, logo, api, hasilView, waktu, tanggal } from "/assets/ui.js";

const root = document.getElementById("app");
root.innerHTML = `<div class="screen px-page-margin py-section gap-section"><header class="flex items-center gap-gutter-md">${logo(32)}<div><h1 class="font-headline text-title-lg text-light-primary">Hasil Pemilu SuaraDigital</h1><p class="muted">Simulasi. Semua kandidat dan partai fiktif.</p></div></header>
  <main id="isi" class="flex flex-col gap-gutter-lg" aria-live="polite"><p class="muted">Memuat…</p></main></div>`;
const isi = document.getElementById("isi");

const id = new URLSearchParams(location.search).get("id");
const q = id ? `?id=${encodeURIComponent(id)}` : "";

/** Tautan ke hasil pemilu lain yang sudah dihitung. */
async function pemiluLain(sekarang) {
  const lain = (await api("GET", "/api/pemilu")).filter((p) => p.election_id !== sekarang && (p.aktif || p.state === "dihitung"));
  return lain.length ? `<section class="card flex flex-col gap-gutter-md"><h2 class="font-headline text-title-md">Pemilu lain</h2>${lain.map((p) => `<a href="/hasil/?id=${encodeURIComponent(p.election_id)}" class="flex flex-col border-t border-light-outline-subtle pt-gutter-md"><span class="font-body text-body-md font-semibold text-light-primary underline break-words">${esc(p.name)}</span><span class="muted">Dibuka ${tanggal(p.opens_at)}</span></a>`).join("")}</section>` : "";
}

async function muat() {
  try {
    const h = await api("GET", `/api/hasil${q}`);
    const lain = await pemiluLain(h.election_id);
    if (h.state === "dihitung") {
      isi.innerHTML = `${hasilView(h)}<a href="/verifier/?id=${encodeURIComponent(h.election_id)}#hasil" class="btn-secondary">Audit ulang hasil ini</a>${lain}`;
      return;
    }
    isi.innerHTML = `<section class="card flex flex-col gap-gutter-sm"><h2 class="font-headline text-headline-md">${esc(h.name)}</h2>
      <p class="muted">${h.state === "dibuka" ? `Pemungutan suara masih berlangsung, paling lambat sampai ${waktu(h.closes_at)}. Tidak ada hasil sementara, karena suara baru dibuka setelah pemilihan ditutup.` : "Pemungutan suara sudah ditutup. Hasil muncul di sini setelah pemegang kunci menghitungnya."}</p></section>${lain}`;
  } catch (e) {
    isi.innerHTML = `<p class="error" role="alert">${esc(e.message)}</p>`;
  }
  setTimeout(muat, 10_000);
}
muat();
