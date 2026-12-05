<#
  สร้างชุดไฟล์ส่ง IT โรงพยาบาล (CRHRBU) ด้วยคำสั่งเดียว

  วิธีใช้ (PowerShell ในโฟลเดอร์โปรเจกต์):
      .\scripts\release.ps1
  ทดสอบตัวกันไฟล์ appsettings อย่างเดียว (ไม่ build):
      .\scripts\release.ps1 -SelfTestOnly

  ผลลัพธ์: <outputRoot>\<เวอร์ชัน>_<วันที่ พ.ศ.>_<commit>\
      frontend.7z    หน้าบ้าน (config.js ชี้ production)
      backend.7z     หลังบ้าน (ไม่มี appsettings*.json ทุกไฟล์)
      (นามสกุลตาม archiveFormat ใน release.config.json: "7z" หรือ "zip")
      sql\           สคริปต์ SQL ที่ยังไม่เคยส่ง (ถ้ามี)
      อ่านก่อนติดตั้ง.txt

  ความปลอดภัย:
  - ไม่ติดต่อเซิร์ฟเวอร์จริง ไม่อ่าน/แสดงรหัสผ่าน ไม่แก้ไฟล์ในโปรเจกต์ (นอกจากสร้าง git tag ในเครื่อง)
  - appsettings*.json ถูกกันไว้ 4 ชั้น: ลบออกจากโฟลเดอร์ publish -> ตรวจโฟลเดอร์ -> ตรวจไฟล์ในไฟล์บีบอัดที่สร้างเสร็จแล้ว
    (7z: แตกไฟล์ออกมาตรวจจริง) -> ค้นหาข้อความ connection string ในไฟล์ตั้งค่าทุกไฟล์
    ถ้าชั้นใดพบ จะลบไฟล์บีบอัดทิ้งและหยุดทันที
  - ตัวตรวจถูกทดสอบเองทุกครั้งก่อนเริ่ม (สร้าง zip ปลอมที่มี appsettings แล้วต้องจับได้) ถ้าจับไม่ได้จะไม่ทำต่อ
#>
[CmdletBinding()]
param(
    [switch]$SelfTestOnly,
    [switch]$AllowDirty
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version 2.0
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$RepoRoot = Split-Path -Parent $PSScriptRoot
$Utf8Bom = New-Object System.Text.UTF8Encoding($true)
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Write-Step([string]$text) { Write-Host ""; Write-Host "==> $text" -ForegroundColor Cyan }
function Write-Ok([string]$text) { Write-Host "    [OK] $text" -ForegroundColor Green }
function Stop-Release([string]$text) {
    Write-Host ""
    Write-Host "[หยุด] $text" -ForegroundColor Red
    exit 1
}

# ---------------------------------------------------------------------------
# ตัวกันไฟล์ตั้งค่าของเซิร์ฟเวอร์ (หัวใจของสคริปต์นี้)
# ---------------------------------------------------------------------------
# ชื่อไฟล์ที่ห้ามอยู่ใน backend.zip (ไม่สนตัวพิมพ์เล็ก/ใหญ่ อยู่โฟลเดอร์ไหนก็ตาม)
$ForbiddenNamePattern = '(^|[\\/])appsettings[^\\/]*\.json$'
# ข้อความที่บ่งว่าไฟล์มี connection string / รหัสผ่าน
$SecretContentPattern = '(?i)(ConnectionStrings|Password\s*=|Pwd\s*=|User\s*Id\s*=|Uid\s*=)'
$TextExtensions = @('.json', '.config', '.xml', '.txt', '.ini', '.env')

function Get-ForbiddenEntries([string]$zipPath) {
    # คืนรายการปัญหาที่พบใน zip (ว่าง = ผ่าน)
    $problems = New-Object System.Collections.Generic.List[string]
    $zip = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
    try {
        foreach ($entry in $zip.Entries) {
            $name = $entry.FullName
            if ($name -match $ForbiddenNamePattern) {
                $problems.Add("พบไฟล์ต้องห้าม: $name")
                continue
            }
            $ext = [System.IO.Path]::GetExtension($name).ToLowerInvariant()
            if ($TextExtensions -contains $ext -and $entry.Length -lt 5MB) {
                $reader = New-Object System.IO.StreamReader($entry.Open())
                try { $content = $reader.ReadToEnd() } finally { $reader.Dispose() }
                if ($content -match $SecretContentPattern) {
                    $problems.Add("พบข้อความคล้าย connection string/รหัสผ่านในไฟล์: $name")
                }
            }
        }
    } finally {
        $zip.Dispose()
    }
    return ,$problems
}

function Get-ForbiddenInFolder([string]$folder) {
    # ตรวจแบบเดียวกับ Get-ForbiddenEntries แต่ตรวจจากโฟลเดอร์ (ใช้กับไฟล์ 7z ที่แตกออกมา)
    $problems = New-Object System.Collections.Generic.List[string]
    $root = (Resolve-Path -LiteralPath $folder).Path.TrimEnd('\') + '\'
    foreach ($f in (Get-ChildItem -LiteralPath $folder -Recurse -File)) {
        $rel = $f.FullName.Substring($root.Length)
        if ($rel -match $ForbiddenNamePattern) { $problems.Add("พบไฟล์ต้องห้าม: $rel"); continue }
        if ($TextExtensions -contains $f.Extension.ToLowerInvariant() -and $f.Length -lt 5MB) {
            if ([System.IO.File]::ReadAllText($f.FullName) -match $SecretContentPattern) {
                $problems.Add("พบข้อความคล้าย connection string/รหัสผ่านในไฟล์: $rel")
            }
        }
    }
    return ,$problems
}

function Invoke-GuardSelfTest {
    # สร้าง zip ปลอมที่มีไฟล์ต้องห้ามหลายแบบ ตัวตรวจต้องจับได้ครบ และ zip ที่สะอาดต้องผ่าน
    $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("crhrbu-guard-" + [guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Path $tmp | Out-Null
    try {
        $bad = Join-Path $tmp "bad"; $clean = Join-Path $tmp "clean"
        New-Item -ItemType Directory -Path (Join-Path $bad "sub") -Force | Out-Null
        New-Item -ItemType Directory -Path $clean | Out-Null
        [System.IO.File]::WriteAllText((Join-Path $bad "appsettings.json"), "{}", $Utf8NoBom)
        [System.IO.File]::WriteAllText((Join-Path $bad "sub\AppSettings.Production.JSON"), "{}", $Utf8NoBom)
        [System.IO.File]::WriteAllText((Join-Path $bad "other.config"), "Server=x;Password=y", $Utf8NoBom)
        [System.IO.File]::WriteAllText((Join-Path $clean "RBUAPI.dll"), "x", $Utf8NoBom)
        [System.IO.File]::WriteAllText((Join-Path $clean "web.config"), "<configuration />", $Utf8NoBom)
        $badZip = Join-Path $tmp "bad.zip"; $cleanZip = Join-Path $tmp "clean.zip"
        [System.IO.Compression.ZipFile]::CreateFromDirectory($bad, $badZip)
        [System.IO.Compression.ZipFile]::CreateFromDirectory($clean, $cleanZip)

        $badFound = Get-ForbiddenEntries $badZip
        $cleanFound = Get-ForbiddenEntries $cleanZip
        if ($badFound.Count -ne 3) {
            Stop-Release "ตัวตรวจ appsettings ทำงานผิดปกติ (จับไฟล์ทดสอบได้ $($badFound.Count) จาก 3) ไม่สร้างชุดส่ง IT"
        }
        if ($cleanFound.Count -ne 0) {
            Stop-Release "ตัวตรวจ appsettings ทำงานผิดปกติ (zip ที่สะอาดถูกจับว่าผิด) ไม่สร้างชุดส่ง IT"
        }
        $badFolder = Get-ForbiddenInFolder $bad
        $cleanFolder = Get-ForbiddenInFolder $clean
        if ($badFolder.Count -ne 3 -or $cleanFolder.Count -ne 0) {
            Stop-Release "ตัวตรวจ appsettings แบบโฟลเดอร์ (ใช้กับ 7z) ทำงานผิดปกติ ไม่สร้างชุดส่ง IT"
        }
        Write-Ok "ตัวตรวจจับ appsettings.json / AppSettings.Production.JSON ในโฟลเดอร์ย่อย / connection string ได้ครบ"
    } finally {
        Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
    }
}

function Invoke-Native([string]$exe, [string[]]$arguments, [string]$workDir, [string]$what) {
    Push-Location $workDir
    try {
        & $exe @arguments
        if ($LASTEXITCODE -ne 0) { Stop-Release "$what ไม่สำเร็จ (exit code $LASTEXITCODE)" }
    } finally {
        Pop-Location
    }
}

function Get-GitOutput([string[]]$arguments) {
    $out = & git -C $RepoRoot @arguments 2>$null
    if ($LASTEXITCODE -ne 0) { return $null }
    return $out
}

# ---------------------------------------------------------------------------
Write-Step "ทดสอบตัวกันไฟล์ appsettings"
Invoke-GuardSelfTest
if ($SelfTestOnly) { Write-Host ""; Write-Host "ทดสอบเสร็จ (ไม่ได้ build)" -ForegroundColor Green; exit 0 }

$config = Get-Content -LiteralPath (Join-Path $PSScriptRoot "release.config.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$apiUrl = [string]$config.productionApiBaseUrl
$archiveFormat = if ($config.PSObject.Properties.Name -contains "archiveFormat") { ([string]$config.archiveFormat).ToLowerInvariant() } else { "zip" }
if ($archiveFormat -notin @("zip", "7z")) { Stop-Release "archiveFormat ต้องเป็น 7z หรือ zip" }
$SevenZip = $null
if ($archiveFormat -eq "7z") {
    foreach ($c in @("$env:ProgramFiles\7-Zip\7z.exe", "${env:ProgramFiles(x86)}\7-Zip\7z.exe")) {
        if ($c -and (Test-Path -LiteralPath $c)) { $SevenZip = $c; break }
    }
    if (-not $SevenZip) { Stop-Release "ไม่พบ 7-Zip (7z.exe) ติดตั้ง 7-Zip หรือเปลี่ยน archiveFormat เป็น zip ใน release.config.json" }
}
if ($apiUrl -notmatch '^https?://' -or $apiUrl -match 'localhost|127\.0\.0\.1') {
    Stop-Release "productionApiBaseUrl ใน release.config.json ไม่ถูกต้อง: $apiUrl"
}

Write-Step "ตรวจสถานะ git"
$dirty = Get-GitOutput @("status", "--porcelain", "--untracked-files=no")
if ($dirty -and -not $AllowDirty) {
    Write-Host ($dirty -join "`n")
    Stop-Release "มีไฟล์ที่ยังไม่ได้ commit ชุดส่ง IT ต้องตรงกับ commit ที่ระบุ กรุณา commit ก่อน"
}
$commit = (Get-GitOutput @("rev-parse", "--short", "HEAD")) | Select-Object -First 1
$commitFull = (Get-GitOutput @("rev-parse", "HEAD")) | Select-Object -First 1
$branch = (Get-GitOutput @("rev-parse", "--abbrev-ref", "HEAD")) | Select-Object -First 1
Write-Ok "commit $commit ($branch)"

# เวอร์ชันจาก changelog
$version = (& node -e "import('file:///' + process.argv[1].replace(/\\/g,'/')).then(m=>console.log(m.CHANGELOG[0].version))" (Join-Path $RepoRoot "src\data\changelog.js")) | Select-Object -First 1
if (-not $version) { Stop-Release "อ่านเวอร์ชันจาก src\data\changelog.js ไม่ได้" }
$now = Get-Date
$beDate = "{0:00}-{1:00}-{2}" -f $now.Day, $now.Month, ($now.Year + 543)
$releaseName = "{0}_{1}_{2}" -f $version, $beDate, $commit
$outDir = Join-Path $config.outputRoot $releaseName
if (Test-Path -LiteralPath $outDir) {
    $outDir = "{0}_{1:HHmm}" -f $outDir, $now
}
$workDir = Join-Path ([System.IO.Path]::GetTempPath()) ("crhrbu-release-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $workDir | Out-Null

try {
    # -----------------------------------------------------------------------
    Write-Step "หน้าบ้าน: npm run build"
    Invoke-Native "npm.cmd" @("run", "build") $RepoRoot "npm run build"
    $dist = Join-Path $RepoRoot "dist"
    if (-not (Test-Path -LiteralPath (Join-Path $dist "index.html"))) { Stop-Release "ไม่พบ dist\index.html หลัง build" }
    $feStage = Join-Path $workDir "frontend"
    Copy-Item -LiteralPath $dist -Destination $feStage -Recurse
    $configJs = "window.APP_CONFIG = {`r`n  API_BASE_URL: `"$apiUrl`"`r`n};`r`n"
    [System.IO.File]::WriteAllText((Join-Path $feStage "config.js"), $configJs, $Utf8NoBom)
    $checkCfg = [System.IO.File]::ReadAllText((Join-Path $feStage "config.js"))
    if ($checkCfg -match 'localhost|127\.0\.0\.1' -or $checkCfg -notmatch [regex]::Escape($apiUrl)) {
        Stop-Release "config.js ของหน้าบ้านไม่ถูกต้อง"
    }
    Write-Ok "config.js ชี้ไปที่ $apiUrl"

    # -----------------------------------------------------------------------
    Write-Step "หลังบ้าน: dotnet publish ($($config.publishProfile))"
    $beStage = Join-Path $workDir "backend"
    $csproj = Join-Path $RepoRoot $config.backendProject
    Invoke-Native "dotnet" @("publish", $csproj, "-c", "Release", "-nologo", "-v", "minimal",
        "/p:PublishProfile=$($config.publishProfile)", "/p:PublishDir=$beStage\") $RepoRoot "dotnet publish"
    if (-not (Test-Path -LiteralPath (Join-Path $beStage "RBUAPI.dll"))) { Stop-Release "ไม่พบ RBUAPI.dll ในผล publish" }

    # โฟลเดอร์ publish ซ้อน: ผล publish เก่าที่ค้างในโฟลเดอร์โปรเจกต์ (.NET คัดลอกไฟล์ .json/.config ในโปรเจกต์ไปด้วยอัตโนมัติ)
    # โปรแกรมไม่ได้ใช้ ตัดออกทั้งโฟลเดอร์
    $nested = Join-Path $beStage "publish"
    if (Test-Path -LiteralPath $nested) {
        Remove-Item -LiteralPath $nested -Recurse -Force
        Write-Ok "ตัดโฟลเดอร์ publish ซ้อน (ไฟล์เก่าที่โปรแกรมไม่ได้ใช้) ออกแล้ว"
    }

    # ชั้นที่ 1: ลบไฟล์ appsettings ทุกตัว (ทุกโฟลเดอร์ ไม่สนตัวพิมพ์)
    $removed = @(Get-ChildItem -LiteralPath $beStage -Recurse -File | Where-Object { $_.Name -match '^appsettings.*\.json$' })
    foreach ($f in $removed) { Remove-Item -LiteralPath $f.FullName -Force }
    Write-Ok ("ลบไฟล์ตั้งค่าออก {0} ไฟล์: {1}" -f $removed.Count, (($removed | ForEach-Object { $_.Name }) -join ", "))

    # ชั้นที่ 2: ตรวจโฟลเดอร์ซ้ำ
    $left = @(Get-ChildItem -LiteralPath $beStage -Recurse -File | Where-Object { $_.Name -match '^appsettings.*\.json$' })
    if ($left.Count -gt 0) { Stop-Release "ยังมีไฟล์ appsettings เหลือในโฟลเดอร์ publish: $(($left | ForEach-Object { $_.FullName }) -join ', ')" }
    Write-Ok "โฟลเดอร์ publish ไม่มี appsettings*.json"

    # -----------------------------------------------------------------------
    Write-Step "สร้าง zip"
    New-Item -ItemType Directory -Path $outDir -Force | Out-Null
    $feZip = Join-Path $outDir "frontend.zip"
    $beZip = Join-Path $outDir "backend.zip"
    [System.IO.Compression.ZipFile]::CreateFromDirectory($feStage, $feZip)
    [System.IO.Compression.ZipFile]::CreateFromDirectory($beStage, $beZip)

    # ชั้นที่ 3 + 4: ตรวจไฟล์ zip ที่สร้างเสร็จแล้วจริง (ชื่อไฟล์ + เนื้อหาไฟล์ตั้งค่า)
    $beProblems = Get-ForbiddenEntries $beZip
    if ($beProblems.Count -gt 0) {
        Remove-Item -LiteralPath $beZip -Force
        Stop-Release ("backend.zip ไม่ผ่านการตรวจ (ลบ zip ทิ้งแล้ว):`n  " + ($beProblems -join "`n  "))
    }
    Write-Ok "backend.zip: ไม่มี appsettings*.json และไม่มีข้อความ connection string/รหัสผ่าน"
    $feProblems = Get-ForbiddenEntries $feZip
    if ($feProblems.Count -gt 0) {
        Remove-Item -LiteralPath $feZip -Force
        Stop-Release ("frontend.zip ไม่ผ่านการตรวจ (ลบ zip ทิ้งแล้ว):`n  " + ($feProblems -join "`n  "))
    }
    Write-Ok "frontend.zip: ผ่านการตรวจ"

    if ($archiveFormat -eq "7z") {
        Write-Step "สร้าง 7z และตรวจซ้ำโดยแตกไฟล์ออกมา"
        $packs = @(@{ Name = "frontend"; Stage = $feStage }, @{ Name = "backend"; Stage = $beStage })
        foreach ($pack in $packs) {
            $sevenPath = Join-Path $outDir ($pack.Name + ".7z")
            & $SevenZip a -t7z -mx=7 -bso0 -bsp0 $sevenPath (Join-Path $pack.Stage "*")
            if ($LASTEXITCODE -ne 0) { Stop-Release "สร้าง $($pack.Name).7z ไม่สำเร็จ" }
            $check = Join-Path $workDir ("check-" + $pack.Name)
            & $SevenZip x -y -bso0 -bsp0 "-o$check" $sevenPath
            if ($LASTEXITCODE -ne 0) { Remove-Item -LiteralPath $sevenPath -Force; Stop-Release "แตกไฟล์ $($pack.Name).7z เพื่อตรวจไม่สำเร็จ" }
            $found = Get-ForbiddenInFolder $check
            if ($found.Count -gt 0) {
                Remove-Item -LiteralPath $sevenPath -Force
                Stop-Release ("$($pack.Name).7z ไม่ผ่านการตรวจ (ลบทิ้งแล้ว):`n  " + ($found -join "`n  "))
            }
            Write-Ok "$($pack.Name).7z: แตกออกมาตรวจแล้ว ไม่มี appsettings*.json และไม่มีข้อความ connection string/รหัสผ่าน"
        }
        Remove-Item -LiteralPath $feZip, $beZip -Force
        $feZip = Join-Path $outDir "frontend.7z"
        $beZip = Join-Path $outDir "backend.7z"
    }

    # -----------------------------------------------------------------------
    Write-Step "SQL ที่ยังไม่เคยส่ง"
    $prefix = [string]$config.releaseTagPrefix
    $tags = @(Get-GitOutput @("tag", "--list", "$prefix*", "--merged", "HEAD", "--sort=-creatordate"))
    $baseTag = $null
    foreach ($t in $tags) {
        if (-not $t) { continue }
        $tagCommit = (Get-GitOutput @("rev-list", "-n", "1", $t)) | Select-Object -First 1
        if ($tagCommit -ne $commitFull) { $baseTag = $t; break }
    }
    $sqlDir = Join-Path $RepoRoot $config.sqlFolder
    $allSql = @(Get-ChildItem -LiteralPath $sqlDir -Filter "*.sql" -File | Sort-Object Name)
    if ($baseTag) {
        $relSqlFolder = ($config.sqlFolder -replace '\\', '/')
        $changed = @(Get-GitOutput @("diff", "--name-only", "--diff-filter=AM", $baseTag, "HEAD", "--", $relSqlFolder)) |
            Where-Object { $_ } | ForEach-Object { Split-Path $_ -Leaf }
        $toSend = @($allSql | Where-Object { $changed -contains $_.Name })
        $sqlBasis = "เทียบกับการส่งครั้งก่อน ($baseTag)"
    } else {
        $applied = @($config.sqlAlreadyAppliedBeforeFirstRelease)
        $toSend = @($allSql | Where-Object { $applied -notcontains $_.Name })
        $sqlBasis = "ส่งครั้งแรก: ไม่รวมสคริปต์ที่รันบน production แล้ว ($($applied -join ', '))"
    }
    if ($toSend.Count -gt 0) {
        $sqlOut = Join-Path $outDir "sql"
        New-Item -ItemType Directory -Path $sqlOut | Out-Null
        foreach ($f in $toSend) { Copy-Item -LiteralPath $f.FullName -Destination $sqlOut }
        Write-Ok ("{0} ไฟล์: {1}" -f $toSend.Count, (($toSend | ForEach-Object { $_.Name }) -join ", "))
    } else {
        Write-Ok "ไม่มีสคริปต์ SQL ใหม่ในรอบนี้"
    }
    Write-Host "    ($sqlBasis)"

    # -----------------------------------------------------------------------
    Write-Step "ไฟล์อธิบายสำหรับ IT"
    $feHash = (Get-FileHash -LiteralPath $feZip -Algorithm SHA256).Hash
    $beHash = (Get-FileHash -LiteralPath $beZip -Algorithm SHA256).Hash
    $feFile = Split-Path $feZip -Leaf
    $beFile = Split-Path $beZip -Leaf
    $sqlLines = if ($toSend.Count -gt 0) {
        ($toSend | ForEach-Object { "   - sql\" + $_.Name }) -join "`r`n"
    } else { "   (ไม่มีสคริปต์ SQL ในรอบนี้ ข้ามขั้นตอนที่ 1)" }
    $readme = @"
ชุดติดตั้ง CRHRBU เวอร์ชัน $version
วันที่สร้าง: $beDate $("{0:HH:mm}" -f $now)    commit: $commit ($branch)

ลำดับการติดตั้ง
1) สำรองฐานข้อมูล แล้วรันสคริปต์ SQL ตามลำดับเลข (ใช้ client ที่ตั้ง utf8mb4)
$sqlLines
2) หลังบ้าน (API)
   - หยุดเว็บไซต์ / App Pool ของ API
   - แตก $beFile ทับโฟลเดอร์ API เดิม
   - ใน zip ไม่มี appsettings.json / appsettings.Production.json / appsettings.Development.json
     ไฟล์ตั้งค่าเดิมบนเซิร์ฟเวอร์จึงไม่ถูกเขียนทับ ห้ามลบไฟล์เหล่านี้บนเซิร์ฟเวอร์
   - เริ่มเว็บไซต์ / App Pool อีกครั้ง
3) หน้าบ้าน (เว็บ)
   - แตก $feFile ทับโฟลเดอร์เว็บเดิม (config.js ชี้ไปที่ $apiUrl)
4) เปิดเว็บแล้วกด Ctrl+F5 เพื่อโหลดเวอร์ชันใหม่ ตรวจเลขเวอร์ชันท้ายหน้าเป็น $version

ตรวจความครบถ้วนของไฟล์ (SHA256)
   $feFile  $feHash
   $beFile   $beHash

การตรวจที่ทำแล้วก่อนส่ง
   - $beFile ไม่มีไฟล์ appsettings*.json (ตรวจจากไฟล์ที่บีบอัดแล้วจริง)
   - ไม่มีข้อความ connection string / รหัสผ่าน ในไฟล์ตั้งค่า
   - ไม่มีโฟลเดอร์ publish ซ้อน (ถ้าบนเซิร์ฟเวอร์มีโฟลเดอร์ publish อยู่ในโฟลเดอร์ API จากการส่งครั้งก่อน ลบได้ โปรแกรมไม่ได้ใช้)
"@
    [System.IO.File]::WriteAllText((Join-Path $outDir "อ่านก่อนติดตั้ง.txt"), ($readme -replace "`r?`n", "`r`n"), $Utf8Bom)
    Write-Ok "สร้างแล้ว"

    # บันทึกว่าส่งถึง commit นี้แล้ว (git tag ในเครื่อง ไม่ push) ใช้คำนวณ SQL รอบถัดไป
    $tagName = "$prefix$version-$beDate-$commit"
    if (-not (Get-GitOutput @("tag", "--list", $tagName))) {
        & git -C $RepoRoot tag $tagName $commitFull
        if ($LASTEXITCODE -ne 0) { Stop-Release "สร้าง git tag $tagName ไม่สำเร็จ" }
    }
    Write-Ok "git tag $tagName (ในเครื่อง ใช้คำนวณ SQL รอบถัดไป ถ้าไม่ได้ส่งชุดนี้จริงให้ลบด้วย: git tag -d $tagName)"
} finally {
    Remove-Item -LiteralPath $workDir -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ""
Write-Host "เสร็จแล้ว: $outDir" -ForegroundColor Green
Get-ChildItem -LiteralPath $outDir | ForEach-Object { Write-Host ("    " + $_.Name) }
