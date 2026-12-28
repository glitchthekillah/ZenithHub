# [private] Makes a Hub release from this PC. The Android app is built here first and goes up with the release, so
# no release can go out without it (0.1.8 to 0.1.10 did, and phones were never told about them). GitHub then builds
# Windows, Linux and Mac, and only when every file is there does it become the version people are offered.
# Write release-notes\vX.Y.Z.md first, then: .\release.ps1 -Version 0.1.11
param([Parameter(Mandatory)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version)
$ErrorActionPreference = 'Continue'
function Must($what) { if ($LASTEXITCODE) { throw "$what failed." } }
Set-Location $PSScriptRoot
$repo = 'glitchthekillah/ZenithHub'; $notes = "release-notes\v$Version.md"
if (-not (Test-Path $notes)) { throw "Write $notes first." }
$t = [IO.File]::ReadAllText("$PWD\package.json"); $i = $t.IndexOf('"version": "') + 12
[IO.File]::WriteAllText("$PWD\package.json", $t.Substring(0, $i) + $Version + $t.Substring($t.IndexOf('"', $i)))
$apk = "$PWD\dist\ZenithHub_${Version}_android.apk"
if (-not (Test-Path $apk)) {
  Remove-Item dist\ZenithHub_android.apk -ErrorAction SilentlyContinue
  & .\build-android.ps1
  Set-Location $PSScriptRoot
  if (-not (Test-Path dist\ZenithHub_android.apk)) { throw 'The Android app did not build, so nothing was released.' }
  Copy-Item dist\ZenithHub_android.apk $apk
}
git add package.json $notes
git commit -q -m "[private] Zenith Hub $Version"
git push -q origin HEAD; Must 'The push'
gh release create "v$Version" $apk --repo $repo --target main --title "v$Version" --notes-file $notes --prerelease; Must 'The release'
Start-Sleep 20
$run = gh run list -R $repo --workflow release.yml --limit 1 --json databaseId -q '.[].databaseId'
gh run watch $run -R $repo --exit-status --interval 30 | Out-Null; Must "The build on GitHub (run $run)"
$have = @(gh release view "v$Version" -R $repo --json assets -q '.assets[].name')
foreach ($end in '_android.apk', '_x64-setup.exe', '_amd64.AppImage', '_amd64.deb', '_universal.dmg') { if (-not ($have | Where-Object { $_.EndsWith($end) })) { throw "The release has no $end, so nobody is offered it yet." } }
gh release edit "v$Version" -R $repo --prerelease=false --latest; Must 'Opening the release'
"Released Zenith Hub $Version."
