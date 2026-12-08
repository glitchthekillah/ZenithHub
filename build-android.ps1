# Builds the Android (phone and TV) APK on Windows, using the toolchain in ZenithRPG\.tools
$t = "C:\Users\szajf\My Projects\ZenithRPG\.tools"
$env:JAVA_HOME = "$t\jdk21"; $env:ANDROID_HOME = "$t\android"; $env:NDK_HOME = "$t\android\ndk\27.0.12077973"
$env:PATH = "$t\jdk21\bin;$t\android\platform-tools;$env:PATH"
Set-Location $PSScriptRoot
$log = "$PSScriptRoot\build-android.log"; $started = Get-Date
"START $started" | Out-File $log -Encoding utf8
if (-not (Test-Path src-tauri\gen\android)) { npx tauri android init --ci 2>&1 | Out-File $log -Append -Encoding utf8 }
npx tauri android build --apk --target aarch64 2>&1 | Out-File $log -Append -Encoding utf8
npx tauri android build --apk --target armv7 2>&1 | Out-File $log -Append -Encoding utf8
Set-Location src-tauri\gen\android
$gradleArgs = @("-PabiList=arm64-v8a,armeabi-v7a", "-ParchList=arm64,arm", "-PtargetList=aarch64,armv7")
.\gradlew.bat assembleUniversalRelease @gradleArgs 2>&1 | Out-File $log -Append -Encoding utf8
$apk = Get-ChildItem app\build\outputs\apk -Recurse -Filter *.apk -EA SilentlyContinue | Where-Object LastWriteTime -gt $started | Sort LastWriteTime -Desc | Select -First 1
if ($apk) { New-Item -ItemType Directory -Force "$PSScriptRoot\dist" | Out-Null; Copy-Item $apk.FullName "$PSScriptRoot\dist\ZenithHub_android.apk" -Force; "APK $($apk.FullName)" } else { 'NO APK'; Get-Content $log | Select-String 'error|What went wrong|FAILED' | Select-Object -First 10 }
