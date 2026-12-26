// Bagian antarmuka yang dipakai bersama oleh ketiga aplikasi.
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const icon = (name, cls = "text-[20px]") => `<span class="material-symbols-outlined ${cls}" aria-hidden="true">${name}</span>`;
export const logo = (size) => `<svg width="${size}" height="${size}" viewBox="0 0 36 36" fill="none" aria-hidden="true"><path d="M18 3L5.5 8.25V17.25C5.5 25.125 10.83 32.43 18 34.25C25.17 32.43 30.5 25.125 30.5 17.25V8.25L18 3Z" fill="#1E3A5F"/><path d="M13.25 18.25L16.5 21.5L23.25 14.75" stroke="#0D9488" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** Di aplikasi Android, permintaan API lewat jembatan native; halamannya sendiri dibundel dalam APK. */
export const native = globalThis.NativeHttp ?? null;
const pending = new Map();
let nextId = 1;
if (native) native.onmessage = ({ data }) => {
  const m = JSON.parse(data), p = pending.get(m.id);
  pending.delete(m.id);
  m.status ? p?.resolve({ ok: m.status >= 200 && m.status < 300, status: m.status, json: async () => JSON.parse(m.body) }) : p?.reject(new Error("jaringan"));
};
const nativeFetch = (path, { method, headers, body }) => new Promise((resolve, reject) => {
  const id = nextId++;
  pending.set(id, { resolve, reject });
  native.postMessage(JSON.stringify({ id, path, method, body: body ?? null, auth: headers.Authorization ?? null, undangan: headers["X-Kode-Undangan"] ?? null }));
});

/** Simpan PNG: ke galeri di Android, sebagai unduhan di web. */
export function saveImage(canvas, name) {
  const url = canvas.toDataURL("image/png");
  if (globalThis.NativeImage) return new Promise((resolve, reject) => {
    NativeImage.onmessage = ({ data }) => (data === "ok" ? resolve() : reject(new Error("Gambar tidak dapat disimpan di perangkat ini.")));
    NativeImage.postMessage(JSON.stringify({ name, png: url.split(",")[1] }));
  });
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  return Promise.resolve();
}

/** Kode undangan dari panitia; hanya diperlukan bila server diakses lewat internet. */
export const undangan = {
  get: () => localStorage.getItem("suaradigital.undangan"),
  set: (v) => localStorage.setItem("suaradigital.undangan", v),
};

export async function api(method, path, body, token) {
  let res;
  try {
    res = await (native ? nativeFetch : fetch)(path, {
      method,
      headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }), ...(undangan.get() && { "X-Kode-Undangan": undangan.get() }) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error("Server tidak dapat dihubungi. Periksa koneksi Anda.");
  }
  // Balasan server kita selalu JSON; selain itu berasal dari perantara, misalnya tunnel yang sudah ditutup.
  const data = await res.json().catch(() => {
    throw new Error("Server simulasi tidak aktif atau alamatnya sudah berganti. Minta tautan atau APK terbaru dari panitia.");
  });
  if (!res.ok) throw Object.assign(new Error(data.error || "Terjadi kesalahan."), { status: res.status, code: data.code });
  return data;
}

export function showError(el, message) {
  el.textContent = message ?? "";
  el.hidden = !message;
}

/** Jalankan aksi async: kunci tombol dan tampilkan galat di `errorEl`. */
export async function busy(btn, errorEl, fn) {
  if (btn.disabled) return;
  btn.disabled = true;
  showError(errorEl);
  try {
    await fn();
  } catch (e) {
    showError(errorEl, e.message);
  } finally {
    btn.disabled = false;
  }
}

/** Nyalakan kamera pada <video>; kembalikan fungsi untuk mematikannya. */
export async function startCamera(video, facingMode) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("Kamera tidak tersedia di perangkat ini.");
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  } catch {
    throw new Error("Kamera tidak dapat dibuka. Periksa izin kamera, atau gunakan pilihan tanpa kamera.");
  }
  const stop = () => stream.getTracks().forEach((t) => t.stop());
  if (!video.isConnected) return stop(), stop;
  video.srcObject = stream;
  await video.play().catch(() => {});
  return stop;
}

export const STATUS_PETISI = {
  menunggu: ["Menunggu keputusan", "bg-info-container text-on-info-container"],
  disetujui: ["Disetujui", "bg-verified-container text-on-verified-container"],
  ditolak: ["Ditolak", "bg-light-error-container text-light-on-error-container"],
};
export const lencana = (status) => `<span class="self-start px-gutter-md py-gutter-xs rounded-full font-label text-label-md ${STATUS_PETISI[status][1]}">${STATUS_PETISI[status][0]}</span>`;
export const tanggal = (iso) => new Date(iso).toLocaleDateString("id-ID", { dateStyle: "long" });
/** Tombol muat ulang: ikon berputar selama `fn` berjalan, minimal sebentar agar terlihat. */
export const tombolSegarkan = `<button type="button" data-segarkan aria-label="Muat ulang" title="Muat ulang" class="btn-icon shrink-0">${icon("refresh")}</button>`;
export async function putar(btn, fn) {
  if (btn.disabled) return;
  btn.disabled = true;
  btn.firstElementChild.classList.add("animate-spin");
  try { await Promise.all([fn(), new Promise((r) => setTimeout(r, 500))]); }
  finally { btn.disabled = false; btn.firstElementChild.classList.remove("animate-spin"); }
}
export const blobDari = ({ data, tipe }) => new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: tipe });

const persen = (n, dari) => `${String(dari ? Math.round((n / dari) * 1000) / 10 : 0).replace(".", ",")}%`;
export const waktu = (iso) => new Date(iso).toLocaleString("id-ID", { dateStyle: "long", timeStyle: "short" });

/** Perolehan satu dapil: kandidat teratas ditandai, seri dinyatakan seri. */
export function resultCard(c) {
  const max = Math.max(...Object.values(c.totals));
  const unggul = max ? c.candidates.filter((k) => c.totals[k.id] === max) : [];
  return `<article class="card flex flex-col gap-gutter-lg break-inside-avoid">
    <header class="flex flex-col gap-gutter-xs"><h3 class="font-headline text-title-lg">${esc(c.name)}</h3>
      <p class="muted">${c.suara} suara${c.dpt === null ? "" : ` dari ${c.dpt} pemilih terdaftar (${persen(c.suara, c.dpt)})`}</p></header>
    ${unggul.length ? `<p class="flex items-center gap-gutter-sm rounded-md px-gutter-lg py-gutter-md bg-verified-container text-on-verified-container font-body text-body-md">${icon("check_circle")}<span>${unggul.length === 1 ? `Terpilih: <strong>${esc(unggul[0].name)}</strong>` : `Seri: <strong>${unggul.map((k) => esc(k.name)).join(", ")}</strong>`}</span></p>` : `<p class="muted">Tidak ada suara yang masuk.</p>`}
    ${c.candidates.map((k) => {
      const n = c.totals[k.id];
      return `<div class="flex flex-col gap-gutter-xs"><div class="flex items-baseline justify-between gap-gutter-md"><span class="font-body text-body-md ${unggul.includes(k) ? "font-semibold" : ""}">${esc(k.number)} ${esc(k.name)}</span>
        <span class="font-mono text-mono-md tabular-nums whitespace-nowrap">${n} (${persen(n, c.suara)})</span></div>
        <span class="font-label text-label-sm text-light-on-surface-muted">${esc(k.party)}</span>
        <div class="h-2 rounded-full bg-light-surface-muted overflow-hidden" aria-hidden="true"><div class="h-full rounded-full ${unggul.includes(k) ? "bg-accent" : "bg-light-outline"} [print-color-adjust:exact]" style="width:${c.suara ? (n / c.suara) * 100 : 0}%"></div></div></div>`;
    }).join("")}</article>`;
}

/** Seluruh hasil: ringkasan lalu tiap dapil. `h` dari GET /api/hasil. */
export const hasilView = (h) => `<section class="card flex flex-col gap-gutter-md">
    <div class="flex flex-col gap-gutter-xs"><h2 class="font-headline text-headline-md">${esc(h.name)}</h2>${h.dihitung_pada ? `<p class="muted">Dihitung ${waktu(h.dihitung_pada)}</p>` : ""}</div>
    <dl class="flex flex-col gap-gutter-md">${[
      ["Suara dihitung", h.suara],
      ...(h.dpt === null ? [] : [["Partisipasi", `${persen(h.suara, h.dpt)} dari ${h.dpt} pemilih`]]),
      ["Suara lama yang digantikan", h.digantikan],
    ].map(([a, b]) => `<div class="flex justify-between gap-gutter-md border-t border-light-outline-subtle pt-gutter-md"><dt class="muted">${a}</dt><dd class="font-body text-body-md font-semibold text-right">${esc(b)}</dd></div>`).join("")}</dl></section>
  ${h.contests.map(resultCard).join("")}`;
