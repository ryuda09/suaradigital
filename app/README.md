# SuaraDigital (prototipe)

Butuh Node.js 24 atau lebih baru. Tidak perlu `npm install` untuk menjalankan.

```
npm start          # http://localhost:3000
npm run reset      # hapus semua data dan mulai pemilu baru (hentikan server dulu)
npm test           # uji alur penuh dengan database sementara
npm run build:css  # hanya bila mengubah tampilan (perlu npm install)
```

| Aplikasi | Alamat |
| --- | --- |
| Voter App | `/voter/` |
| Verifier App | `/verifier/` |
| Panitia (tutup dan hitung) | `/panitia/` |

## Data contoh

- Pemilih: buka "Data contoh untuk prototipe" di halaman masuk. Bima Contoh sengaja tidak ada di DPT.
- OTP: tampil di layar.
- Kata sandi panitia: `panitia-demo` (ubah lewat variabel `ADMIN_PASSWORD`).
- Frasa pemegang kunci 1 sampai 5: `amanat-satu`, `amanat-dua`, `amanat-tiga`, `amanat-empat`, `amanat-lima`. Minimal tiga.
- Pemilu dibuka 30 hari sejak server pertama kali dijalankan. Data awal ada di `server/seed.js`.

## Susunan

| Berkas | Peran | Database (`data/`) |
| --- | --- | --- |
| `server/auth.js` | Auth dan e-KYC, DPT, PIN, sesi | `auth.db` |
| `server/collector.js` | Amplop ganda, re-vote | `ballots.db` |
| `server/board.js` | Papan pengumuman append-only berantai hash | `bulletin.db` |
| `server/ruang.js` | Folder data terpisah per pemilu | `daftar-pemilu.json` |
| `server/tally.js` | Lepas amplop, acak, hitung, dekripsi | `tally.db` |
| `server/petisi.js` | Petisi, lampiran, dukungan, persetujuan panitia | `petisi.db` |
| `server/election.js` | Key ceremony 3 dari 5 | `trustees/` |
| `shared/crypto.js` | ElGamal, ZKP, threshold, audit (dipakai browser dan server) | |

## Sungguhan dan simulasi

Berjalan sungguhan: enkripsi ElGamal 2048-bit di browser, bukti Chaum-Pedersen, tanda tangan ECDSA, re-vote,
penghitungan homomorfik, dekripsi threshold, dan audit ulang di browser.

Disimulasikan: pengiriman OTP, OCR e-KTP, liveness dan pencocokan wajah, serta data Dukcapil dan DPT.

## Batasan (jangan dipakai untuk pemilu nyata)

- Liveness dan e-KTP tidak membuktikan apa pun: server mempercayai laporan aplikasi.
- Semua layanan berjalan dalam satu proses. Kode dan databasenya terpisah, tetapi belum dipisah per server,
  belum memakai mutual TLS, dan penghitungan belum offline.
- Kunci dibuat oleh satu program lalu dipecah, dan semua pecahan tersimpan di komputer yang sama.
- Setelah penghitungan, kode yang digantikan bisa dikenali karena tidak ada di daftar suara yang dihitung.
  Orang yang memaksa pemilih dan memegang kodenya dapat mengetahui adanya re-vote.
- Bila suara di satu dapil sangat sedikit, totalnya sendiri dapat membuka pilihan pemilih.
- Kode QR membuktikan suara tercatat utuh, bukan bahwa perangkat mengenkripsi kandidat yang benar.
- Kamera dan enkripsi browser hanya aktif di `localhost` atau HTTPS. Untuk mencoba dari ponsel, pasang HTTPS lebih dulu.

Pihak ketiga: qrcode-generator (MIT) dan jsQR (Apache-2.0) di `public/vendor`; font Inter, Plus Jakarta Sans, Source Code Pro (OFL)
dan Material Symbols (Apache-2.0) di `public/assets/fonts`. Berkas `ikon.woff2` hanya memuat ikon yang dipakai.

## Aplikasi Android (folder `../android`)

Dua aplikasi terpisah: **SuaraDigital** (pemilih) dan **Verifier SuaraDigital**. Bila aplikasi Verifier belum terpasang,
tombolnya membuka versi web di browser (perlu server HTTPS). Tampilan dan kode enkripsi dibundel
di dalam APK dari `public/` dan `shared/`; hanya panggilan `/api/` yang memakai jaringan.

```
powershell -ExecutionPolicy Bypass -File mulai-android.ps1          # dari folder suaradigital
powershell -ExecutionPolicy Bypass -File mulai-android.ps1 -Build   # setelah mengubah kode
```

Skrip menyalakan server, emulator `suaradigital`, memasang kedua APK, lalu membuka aplikasi pemilih.
Emulator menghubungi server di komputer lewat `10.0.2.2:3000`. Untuk ponsel sungguhan, sediakan server HTTPS dan
bangun dengan `gradlew assembleDebug -PserverUrl=https://alamat-anda`. APK ini build debug, bukan untuk dirilis.

## Dibuka ke internet

```
winget install Cloudflare.cloudflared                               # sekali saja
powershell -ExecutionPolicy Bypass -File mulai-online.ps1           # dari folder suaradigital
```

Skrip membuat `app/rahasia.json` (kode undangan, sandi panitia, frasa pemegang kunci), membuka tunnel, dan membuat APK di
`apk-online/`. Alamat berubah setiap kali tunnel dibuka, jadi APK lama tidak berlaku lagi. Pakai `-Alamat https://...`
bila punya alamat tetap. Setelah `rahasia.json` ada, sandi dan frasa contoh di atas tidak berlaku.

Lewat internet: halaman panitia tidak tersedia, masuk perlu kode undangan, dan papan pengumuman serta Verifier tetap publik.
Tanpa `rahasia.json`, server menolak semua permintaan dari luar.

## Hasil pemilu

1. Di halaman panitia, tutup pemungutan suara, lalu isi minimal 3 frasa pemegang kunci.
2. Hasil langsung tampil di sana, dengan tombol cetak berita acara (PDF), unduh CSV, dan tautan publik.

Halaman publik `/hasil/` memperbarui diri setiap 10 detik dan tidak memerlukan login. Tidak ada hasil sementara sebelum
penghitungan. Data ringkasnya tersedia di `GET /api/hasil`.

## Petisi

1. Pemilih yang sudah masuk membuka tab **Petisi**, lalu **Buat petisi** (lampiran JPG, PNG, atau PDF, maksimal 2 MB).
2. Petisi langsung tampil di **Berjalan** dan bisa didukung pemilih lain, satu dukungan per pemilih.
3. Panitia memutuskan di tab **Petisi** pada halaman panitia: setujui, atau tolak dengan alasan. Keputusan bersifat final.
4. Petisi ditutup dan pindah ke **Selesai** selama 30 hari dengan keterangan disetujui atau ditolak.

Nama pembuat ditampilkan. Panitia bisa menyembunyikan petisi yang sudah ditutup bila isinya tidak pantas. Setelah 30 hari,
petisi hanya terlihat oleh pembuatnya dan panitia. Setiap pemilih maksimal punya 3 petisi menunggu.

## Pemilu baru

Di halaman panitia, tekan **Selenggarakan pemilu baru**, isi nama, waktu penutupan, dan 2 sampai 10 kandidat, lalu mulai.
Satu daftar kandidat berlaku untuk semua pemilih. Setiap pemilu punya kunci dan folder data sendiri di
`data/pemilu/<id>/` (pemilu pertama langsung di `data/`). Hasil lama tetap bisa dibuka dan diaudit lewat `?id=<id>`.
Bila pemilu yang berjalan belum dihitung, panitia harus menyetujui penggantiannya, dan suaranya tidak akan dihitung.
