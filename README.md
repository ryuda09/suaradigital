# SuaraDigital

Prototipe pemungutan suara digital: aplikasi pemilih, Verifier, halaman panitia, dan petisi. Semua pemilih, kandidat, dan
partai fiktif. OTP, pindai e-KTP, dan verifikasi wajah disimulasikan. **Bukan untuk pemilu sungguhan.**

| Folder | Isi |
|---|---|
| `app/` | Server Node.js, SQLite, dan aplikasi web. Penjelasan lengkap di [app/README.md](app/README.md) |
| `android/` | Aplikasi Android (pemilih dan Verifier) |
| `stitch_suaradigital_secure_voting_app/`, `suaradigital.txt` | Rancangan awal |

## Menjalankan

Perlu Node.js 24.

```
cd app
npm start
```

- Pemilih: http://localhost:3000/voter/
- Verifier: http://localhost:3000/verifier/
- Panitia: http://localhost:3000/panitia/

Di Windows, `mulai-android.ps1` menjalankan server dan emulator, dan `mulai-online.ps1` membukanya ke internet lewat
Cloudflare Tunnel. `app/rahasia.json` dan `app/data/` dibuat di komputer masing-masing dan tidak disimpan di repo ini.
