import { rahasia } from "./rahasia.js";

// Data simulasi. Semua NIK sengaja memakai tanggal yang mustahil agar tidak cocok dengan orang nyata.
export const ELECTION = {
  election_id: "DEWAN-PROTO-2026",
  name: "Pemilihan Dewan Kota 2026",
  duration_days: 30,
  threshold: 3,
  contests: [
    {
      dapil_id: "DKI-04",
      name: "Dapil 04",
      candidates: [
        { id: "kandidat_01", number: "01", name: "Nadia Kusuma", party: "Koalisi Infrastruktur Warga", photo: "/assets/img/kandidat-1.jpg" },
        { id: "kandidat_02", number: "02", name: "Hendra Wijaya", party: "Aliansi Warga Independen", photo: "/assets/img/kandidat-2.jpg" },
        { id: "kandidat_03", number: "03", name: "Siti Rahmawati", party: "Forum Transparansi Publik", photo: "/assets/img/kandidat-3.jpg" },
      ],
    },
    {
      dapil_id: "DKI-05",
      name: "Dapil 05",
      candidates: [
        { id: "kandidat_01", number: "01", name: "Bagas Pranoto", party: "Koalisi Infrastruktur Warga", photo: null },
        { id: "kandidat_02", number: "02", name: "Laras Wibisono", party: "Forum Transparansi Publik", photo: null },
      ],
    },
  ],
};

// dapil null = ada di Dukcapil tetapi tidak terdaftar di DPT
export const CITIZENS = [
  { nik: "3175882144090042", kk: "3175880101100001", nama: "Rina Contoh", tgl_lahir: "1990-04-21", dapil: "DKI-04" },
  { nik: "3175881199900017", kk: "3175880101100002", nama: "Dimas Contoh", tgl_lahir: "1988-09-11", dapil: "DKI-04" },
  { nik: "3175885599900023", kk: "3175880101100003", nama: "Wulan Contoh", tgl_lahir: "1995-12-05", dapil: "DKI-04" },
  { nik: "3175880799900031", kk: "3175880101100004", nama: "Agus Contoh", tgl_lahir: "1979-02-07", dapil: "DKI-05" },
  { nik: "3175886399900048", kk: "3175880101100005", nama: "Maya Contoh", tgl_lahir: "2001-07-23", dapil: "DKI-05" },
  { nik: "3175881699900055", kk: "3175880101100006", nama: "Bima Contoh", tgl_lahir: "2011-03-16", dapil: null },
];

export const ADMIN_PASSWORD = rahasia?.kata_sandi_panitia ?? (process.env.ADMIN_PASSWORD || "panitia-demo");
export const TRUSTEES = [
  { id: 1, name: "Admin Sistem", passphrase: "amanat-satu" },
  { id: 2, name: "Pengawas Pemilu", passphrase: "amanat-dua" },
  { id: 3, name: "Auditor Independen", passphrase: "amanat-tiga" },
  { id: 4, name: "Saksi Akademisi", passphrase: "amanat-empat" },
  { id: 5, name: "Saksi Masyarakat", passphrase: "amanat-lima" },
].map((t) => ({ ...t, passphrase: rahasia?.frasa_pemegang_kunci[t.id] ?? t.passphrase }));
