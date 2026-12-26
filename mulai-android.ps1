# Menjalankan simulasi SuaraDigital: server, emulator Android, lalu kedua aplikasi.
# Pakai -Build untuk membangun ulang APK setelah kode diubah.
param([switch]$Build)
$ErrorActionPreference = 'Stop'
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }
$adb = "$sdk\platform-tools\adb.exe"
$serial = 'emulator-5580'
$avd = 'suaradigital'
$apk = "$PSScriptRoot\android\app\build\outputs\apk"

function Test-Server {
    try { (Invoke-WebRequest 'http://localhost:3000/api/election' -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200 } catch { $false }
}
function Test-Booted {
    # Galat adb saat emulator belum siap memang wajar
    $ErrorActionPreference = 'Continue'
    "$(& $adb -s $serial shell getprop sys.boot_completed 2>$null)".Trim() -eq '1'
}

if ($Build -or -not (Test-Path "$apk\pemilih\debug\app-pemilih-debug.apk") -or -not (Test-Path "$apk\verifier\debug\app-verifier-debug.apk")) {
    Write-Host 'Membangun APK...'
    # Hanya menunggu gradlew, bukan daemon Gradle yang tetap hidup di latar belakang
    $g = Start-Process "$PSScriptRoot\android\gradlew.bat" -ArgumentList 'assembleDebug', '-q' -WorkingDirectory "$PSScriptRoot\android" -NoNewWindow -PassThru
    $null = $g.Handle
    $g.WaitForExit()
    if ($g.ExitCode) { throw 'Build APK gagal.' }
}

if (Test-Server) { Write-Host 'Server sudah berjalan.' }
else {
    Write-Host 'Menjalankan server (jendela terpisah)...'
    Start-Process node -ArgumentList 'server/index.js' -WorkingDirectory "$PSScriptRoot\app"
    for ($i = 0; -not (Test-Server); $i++) { if ($i -ge 20) { throw 'Server tidak menyala.' }; Start-Sleep 1 }
}

if (-not (Test-Booted)) {
    if (-not (Test-Path "$env:USERPROFILE\.android\avd\$avd.avd")) {
        Write-Host 'Membuat perangkat virtual...'
        'no' | & "$sdk\cmdline-tools\latest\bin\avdmanager.bat" create avd -n $avd -k 'system-images;android-36;google_apis;x86_64' -d pixel_7 | Out-Null
    }
    Write-Host 'Menyalakan emulator (sekitar satu menit)...'
    Start-Process "$sdk\emulator\emulator.exe" -ArgumentList '-avd', $avd, '-port', '5580', '-no-boot-anim'
    for ($i = 0; -not (Test-Booted); $i++) { if ($i -ge 180) { throw 'Emulator tidak menyala dalam 3 menit.' }; Start-Sleep 1 }
}

foreach ($f in 'verifier', 'pemilih') {
    & $adb -s $serial install -r "$apk\$f\debug\app-$f-debug.apk"
    if ($LASTEXITCODE) { throw "Gagal memasang aplikasi $f." }
}
& $adb -s $serial shell am start -n id.suaradigital.pemilih/id.suaradigital.MainActivity | Out-Null
Write-Host 'Siap. Halaman panitia: http://localhost:3000/panitia/'
