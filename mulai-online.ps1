# Membuka simulasi SuaraDigital ke internet lewat Cloudflare Tunnel, lalu membuat APK untuk alamatnya.
#   -Alamat https://...  pakai alamat HTTPS sendiri (tunnel lain atau server) dan tidak menyalakan cloudflared
param([string]$Alamat, [switch]$TanpaApk)
$ErrorActionPreference = 'Stop'
$app = "$PSScriptRoot\app"
$tunnel = $null
$ip = $null

function Get-Lokal([string]$path, [string[]]$extra = @()) {
    $a = @('-s', '-o', 'NUL', '-m', '5', '-w', '%{http_code}') + $extra + "http://localhost:3000$path"
    & curl.exe @a
}
function Get-Publik([string]$path) {
    $a = @('-s', '-o', 'NUL', '-m', '10', '-w', '%{http_code}')
    if ($ip) { $a += '--resolve', "$(([Uri]$url).Host):443:$ip" }
    & curl.exe @a "$url$path"
}
# Tanya DNS Cloudflare langsung. Bila router ditanya sebelum alamat baru siap, ia mengingat jawaban "tidak ada".
function Get-AlamatIp([string]$nama) {
    $j = & curl.exe -s -m 5 -H 'accept: application/dns-json' "https://cloudflare-dns.com/dns-query?name=$nama&type=A"
    try { ("$j" | ConvertFrom-Json).Answer | Where-Object { $_.type -eq 1 } | Select-Object -First 1 -ExpandProperty data } catch { }
}
function Build-Apk([string[]]$extra = @()) {
    # Hanya menunggu gradlew, bukan daemon Gradle yang tetap hidup di latar belakang
    $g = Start-Process "$PSScriptRoot\android\gradlew.bat" -ArgumentList (@('assembleDebug', '-q') + $extra) -WorkingDirectory "$PSScriptRoot\android" -NoNewWindow -PassThru
    $null = $g.Handle
    $g.WaitForExit()
    if ($g.ExitCode) { throw 'Build APK gagal.' }
}

if ($Alamat) {
    $url = $Alamat.TrimEnd('/')
    if ($url -notmatch '^https://[A-Za-z0-9.-]+(:\d+)?$') { throw 'Alamat harus berupa https://nama-host.' }
} else {
    $cf = Get-Command cloudflared -ErrorAction SilentlyContinue
    if (-not $cf) { throw 'cloudflared belum terpasang. Jalankan: winget install Cloudflare.cloudflared  lalu buka jendela PowerShell baru.' }
}

# 1. Rahasia
if (-not (Test-Path "$app\rahasia.json")) {
    & node "$app\server\siapkan-online.js"
    if ($LASTEXITCODE) { throw 'Rahasia belum dibuat, lihat pesan di atas.' }
}

# 2. Server
if ((Get-Lokal '/api/election') -ne '200') {
    Write-Host 'Menjalankan server (jendela terpisah)...'
    Start-Process node -ArgumentList 'server/index.js' -WorkingDirectory $app
    for ($i = 0; (Get-Lokal '/api/election') -ne '200'; $i++) { if ($i -ge 20) { throw 'Server tidak menyala.' }; Start-Sleep 1 }
}

# 3. Pastikan pengaman aktif SEBELUM dibuka ke internet
$xff = @('-H', 'X-Forwarded-For: 192.0.2.1')
if ((Get-Lokal '/panitia/' $xff) -ne '404' -or (Get-Lokal '/api/demo' $xff) -ne '403') {
    throw 'Pengaman mode online tidak aktif. Tutup jendela server yang lama, lalu jalankan skrip ini lagi.'
}

try {
    # 4. Tunnel
    if (-not $Alamat) {
        Write-Host 'Membuka tunnel...'
        $log = Join-Path $env:TEMP 'suaradigital-tunnel.log'
        $tunnel = Start-Process $cf.Source -ArgumentList 'tunnel', '--no-autoupdate', '--url', 'http://localhost:3000' -PassThru -WindowStyle Hidden -RedirectStandardError $log -RedirectStandardOutput "$log.out"
        for ($i = 0; -not $url; $i++) {
            if ($i -ge 40 -or $tunnel.HasExited) { throw "Tunnel gagal dibuka. Lihat $log" }
            Start-Sleep 1
            $m = Select-String -Path $log, "$log.out" -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1
            if ($m) { $url = $m.Matches[0].Value }
        }
        Write-Host "Menunggu $url siap..."
        for ($i = 0; -not ($ip = Get-AlamatIp ([Uri]$url).Host); $i++) { if ($i -ge 30) { throw "$url belum terdaftar di DNS. Coba jalankan lagi." }; Start-Sleep 2 }
        Start-Sleep 5
    }
    for ($i = 0; (Get-Publik '/api/election') -ne '200'; $i++) { if ($i -ge 30) { throw "$url belum bisa diakses." }; Start-Sleep 2 }
    if ((Get-Publik '/panitia/') -ne '404') { throw 'Halaman panitia terlihat dari internet. Tunnel ditutup.' }

    # 5. APK untuk alamat ini, lalu kembalikan APK emulator
    if (-not $TanpaApk) {
        Write-Host 'Membuat APK...'
        Build-Apk "-PserverUrl=$url"
        $out = New-Item -ItemType Directory -Force "$PSScriptRoot\apk-online"
        Copy-Item "$PSScriptRoot\android\app\build\outputs\apk\pemilih\debug\app-pemilih-debug.apk" "$out\SuaraDigital.apk" -Force
        Copy-Item "$PSScriptRoot\android\app\build\outputs\apk\verifier\debug\app-verifier-debug.apk" "$out\Verifier-SuaraDigital.apk" -Force
        Build-Apk
    }

    $r = Get-Content "$app\rahasia.json" -Raw | ConvertFrom-Json
    Write-Host "`nSIAP"
    Write-Host "  Tautan untuk penguji : $url/voter/"
    Write-Host "  Kode undangan        : $($r.kode_undangan)"
    if (-not $TanpaApk) { Write-Host "  APK                  : $PSScriptRoot\apk-online" }
    Write-Host '  Panitia (komputer ini): http://localhost:3000/panitia/  (sandi di app\rahasia.json)'
    if ($tunnel) { Read-Host "`nBiarkan jendela ini terbuka. Tekan Enter untuk menutup akses internet" | Out-Null }
} finally {
    if ($tunnel -and -not $tunnel.HasExited) { Stop-Process -Id $tunnel.Id; Write-Host 'Akses internet ditutup.' }
}
