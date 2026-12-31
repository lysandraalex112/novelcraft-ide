#Requires -Version 7.4
# The only networked model step is opt-in and uses a fixed synthetic prompt.
param(
    [string]$Code = "$env:LOCALAPPDATA/Programs/Microsoft VS Code/Code.exe",
    [Parameter(Mandatory)][string]$Antigravity,
    [ValidateSet('vs','ag','both')][string]$Target = 'both',
    [ValidatePattern('^nc-https-[a-zA-Z0-9]{6}$')][string]$Fixture,
    [switch]$Compatibility,
    [switch]$Evidence,
    [ValidatePattern('^nc-writing-[a-f0-9]{32}$')][string]$PriorEvidenceTrial,
    [switch]$Migration,
    [switch]$WithSubscription
)

$ErrorActionPreference = 'Stop'
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$vsix = Join-Path $project 'design/novelcraft-0.9.0-preview.28.vsix'
$test = Join-Path $PSScriptRoot 'verify-desktop.cjs'
$env:NC_TRIAL = 'nc-writing-' + [guid]::NewGuid().ToString('N')
$temp = Join-Path ([IO.Path]::GetTempPath()) $env:NC_TRIAL
$env:NC_OUT = Join-Path $project ('output/playwright/a1/desktop-' + $env:NC_TRIAL.Substring(11,8))
New-Item -ItemType Directory -Path $env:NC_OUT | Out-Null
Write-Output ("Evidence " + (Split-Path $env:NC_OUT -Leaf))
$env:NC_SEND_SYNTHETIC = if ($WithSubscription) { 'yes' } else { 'no' }
$env:DEEPSEEK_API_KEY = $null
$env:NOVELCRAFT_API_KEY = $null
$env:OPENAI_API_KEY = $null
$env:GOOGLE_API_KEY = $null
$env:GEMINI_API_KEY = $null

function Get-SmokeListener {
    Get-NetTCPConnection -State Listen -LocalAddress '127.0.0.1' -LocalPort $port -ErrorAction SilentlyContinue
}
function Start-SmokeEditor([string]$Book = '') {
    if (Get-SmokeListener) { throw '测试端口已被占用，未连接。' }
    $arguments = @('--new-window','--user-data-dir',('"'+$profileDir+'"'),'--extensions-dir',('"'+$extensionsDir+'"'),
        "--remote-debugging-port=$port",'--disable-updates','--disable-telemetry','--disable-workspace-trust',
        '--skip-welcome','--skip-release-notes')
    if ($Book) { $arguments += '"' + $Book + '"' }
    Start-Process -FilePath $exe -ArgumentList $arguments -WindowStyle Hidden
    $end = [DateTime]::UtcNow.AddSeconds(35)
    while (!(Get-SmokeListener)) {
        if ([DateTime]::UtcNow -gt $end) { throw '启动测试窗口超时。' }
        Start-Sleep -Milliseconds 300
    }
    Start-Sleep -Seconds 6
}
function Get-PriorEvidenceProfile {
    # Use a previously initialized disposable IDE for reruns. Never copy, edit
    # or approve account setup. Require both synthetic configurations to match.
    $parent = [IO.Path]::GetTempPath()
    foreach ($name in @($PriorEvidenceTrial, 'ag', 'profile')) {
        $parent = Join-Path $parent $name
        $item = Get-Item -LiteralPath $parent -Force
        if (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw '此前的测试目录无效。'
        }
    }
    foreach ($s in @('User/settings.json','User/globalStorage/novelcraft.novelcraft/author-profile.json')) {
        if ((Get-FileHash -LiteralPath (Join-Path $parent $s)).Hash -ne
            (Get-FileHash -LiteralPath (Join-Path $profileDir $s)).Hash) {
            throw '旧配置不是相同的合成稿检查。'
        }
    }
    if (Get-CimInstance -ClassName Win32_Process | Where-Object {
            $_.ExecutablePath -eq $exe -and $_.CommandLine.Contains($parent) }) {
        throw '上次试验的隔离窗口还在运行。'
    }
    return $parent
}
function Invoke-SmokeStep([string]$Step) {
    # Never attach to a pre-existing IDE, even if an unrelated process grabbed the port.
    $lease = Get-SmokeListener
    if (!$lease) { throw '隔离测试窗口未运行。' }
    $ownerProcess = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $($lease.OwningProcess)"
    if ($ownerProcess.ExecutablePath -ne $exe -or !$ownerProcess.CommandLine.Contains($profileDir) -or
        !$ownerProcess.CommandLine.Contains($extensionsDir) -or !$extensionsDir.StartsWith($temp) -or
        (!$profileDir.StartsWith($temp) -and $profileDir -ne $previous)) {
        throw '窗口不属于本次临时配置，已停止。'
    }
    & node $test $Step
    if ($LASTEXITCODE -ne 0) { throw "未通过 $env:NC_HOST $Step" }
    if ($Step -eq 'close') {
        $end = [DateTime]::UtcNow.AddSeconds(15)
        while (Get-SmokeListener) {
            if ([DateTime]::UtcNow -gt $end) { throw '测试窗口未关闭，未强制退出。' }
            Start-Sleep -Milliseconds 300
        }
    }
}
function Test-InstalledFiles {
    $zip = [IO.Compression.ZipFile]::OpenRead($vsix)
    try {
        $checked = [ordered]@{ vsix = (Get-FileHash -LiteralPath $vsix).Hash }
        foreach ($entry in $zip.Entries) {
            if (!$entry.FullName.StartsWith('extension/')) { continue }
            $rel = $entry.FullName.Substring(10)
            if (!$rel -or $rel.Contains('..') -or [IO.Path]::IsPathRooted($rel)) { throw '包内路径异常' }
            $installed = Join-Path (Join-Path $extensionsDir 'novelcraft.novelcraft-0.9.0') $rel
            $stream = $entry.Open()
            try {
                if ($rel -eq 'package.json') {
                    $reader = [IO.StreamReader]::new($stream)
                    # VS Code rewrites JSON numerals (e.g. lineHeight 2.0 -> 2).
                    # Compare values and keys rather than serialized JSON text.
                    $expected = [System.Text.Json.Nodes.JsonNode]::Parse($reader.ReadToEnd())
                    $actual = [System.Text.Json.Nodes.JsonNode]::Parse([IO.File]::ReadAllText($installed))
                    [void]$actual.AsObject().Remove('__metadata')
                    if (![System.Text.Json.Nodes.JsonNode]::DeepEquals($expected, $actual)) {
                        throw '扩展清单与安装包不一致'
                    }
                    $checked[$rel] = 'manifest checked'
                } else {
                    $digest = (Get-FileHash -InputStream $stream).Hash
                    if ($digest -ne (Get-FileHash -LiteralPath $installed).Hash) { throw "包内文件不一致 $rel" }
                    $checked[$rel] = $digest
                }
            } finally { $stream.Dispose() }
        }
        if (!$checked['dist/editor.html'] -or !$checked['dist/extension.cjs']) { throw '安装包缺少核心文件' }
        $checked | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $env:NC_OUT ($env:NC_HOST+'-install.json')) -Encoding utf8
    } finally { $zip.Dispose() }
}

foreach ($label in @('vs','ag')) {
    if ($Target -ne 'both' -and $Target -ne $label) { continue }
    $env:NC_HOST = $label
    $port = if ($label -eq 'vs') { 9441 } else { 9442 }
    $env:NC_PORT = "$port"
    $exe = if ($label -eq 'vs') { $Code } else { $Antigravity }
    $exe = (Resolve-Path -LiteralPath $exe).Path
    $bin = if ($label -eq 'vs') { 'code.cmd' } else { 'antigravity-ide.cmd' }
    $cli = Join-Path (Split-Path $exe -Parent) ('bin/'+$bin)
    $base = Join-Path $temp $label
    $profileDir = Join-Path $base 'profile'
    $extensionsDir = Join-Path $base 'extensions'
    $shelf = Join-Path $base '书柜'
    foreach ($dir in @((Join-Path $profileDir 'User'), $extensionsDir, $shelf)) {
        New-Item -Path $dir -ItemType Directory | Out-Null
    }
    $settings = [ordered]@{
        'files.simpleDialog.enable'=$true
        'window.dialogStyle'='custom'
        'extensions.autoUpdate'=$false
        'extensions.autoCheckUpdates'=$false
        'telemetry.telemetryLevel'='off'
        'update.mode'='none'
        'workbench.startupEditor'='none'
        'workbench.tips.enabled'=$false
        'workbench.enableExperiments'=$false
    }
    if ($label -eq 'vs') { $settings['workbench.colorTheme']='Default Light Modern' }
    [IO.File]::WriteAllText((Join-Path $profileDir 'User/settings.json'), ($settings | ConvertTo-Json))
    & $cli --user-data-dir $profileDir --extensions-dir $extensionsDir --install-extension $vsix --force --disable-telemetry
    if ($LASTEXITCODE -ne 0) { throw '安装失败' }
    Test-InstalledFiles
    if ($Evidence) {
        & bun (Join-Path $project 'scripts/a1/seed.mts')
        if ($LASTEXITCODE -ne 0) { throw '未能建立隔离的合成短稿' }
        if ($PriorEvidenceTrial -and $label -eq 'ag') {
            if ($WithSubscription) { throw '复用临时测试配置时不使用订阅。' }
            $previous = Get-PriorEvidenceProfile
            $profileDir = $previous
        }
        $books = @(Get-ChildItem -LiteralPath $shelf -Directory)
        if ($books.Count -ne 1 -or $books[0].LinkType) { throw '临时书柜目录异常' }
        Start-SmokeEditor $books[0].FullName
        try { Invoke-SmokeStep evidence }
        finally { Invoke-SmokeStep close }
        Write-Output "$label EVIDENCE PASS"
        continue
    }
    if ($Migration) {
        if (!$Fixture) { throw '迁入后台回执测试需要指定隔离 HTTPS 夹具。' }
        $env:NC_HTTPS = Join-Path ([IO.Path]::GetTempPath()) $Fixture
        $cert = Join-Path $env:NC_HTTPS 'cert.pem'
        if (!(Test-Path -LiteralPath $cert -PathType Leaf)) { throw '找不到测试服务的公开证书。' }
        $settings['http.fetchAdditionalSupport'] = $false
        $settings['http.proxySupport'] = 'off'
        [IO.File]::WriteAllText((Join-Path $profileDir 'User/settings.json'), ($settings | ConvertTo-Json))
        $prior = $env:NODE_EXTRA_CA_CERTS
        try {
            $env:NODE_EXTRA_CA_CERTS = $cert
            Start-SmokeEditor
        } finally { $env:NODE_EXTRA_CA_CERTS = $prior }
        Invoke-SmokeStep migrate
        Invoke-SmokeStep imported
        Invoke-SmokeStep close
        Write-Output "$label MIGRATION PASS"
        continue
    }
    if ($Compatibility) {
        # Keep this upgrade test separate from the subscription workflow.
        & node $test seed
        if ($LASTEXITCODE -ne 0) { throw '未能建立升级夹具' }
        $books = @(Get-ChildItem -LiteralPath $shelf -Directory)
        if ($books.Count -ne 1 -or $books[0].LinkType) { throw '临时书柜目录异常' }
        Start-SmokeEditor $books[0].FullName
        Invoke-SmokeStep compatibility
        Invoke-SmokeStep close
        Write-Output "$label COMPATIBILITY PASS"
        continue
    }
    Start-SmokeEditor
    Invoke-SmokeStep create
    Start-Sleep -Seconds 7
    Invoke-SmokeStep local
    if ($WithSubscription) { Invoke-SmokeStep subscription }
    Invoke-SmokeStep close
    $created = @(Get-ChildItem -LiteralPath $shelf -Directory)
    if ($created.Count -ne 1 -or $created[0].LinkType) { throw '测试书柜目录异常' }
    Start-SmokeEditor $created[0].FullName
    Invoke-SmokeStep restart
    Invoke-SmokeStep secrets
    if ($Fixture) {
        $env:NC_HTTPS = Join-Path ([IO.Path]::GetTempPath()) $Fixture
        $cert = Join-Path $env:NC_HTTPS 'cert.pem'
        if (!(Test-Path -LiteralPath $cert -PathType Leaf)) { throw '找不到本机测试服务的公开证书。' }
        Invoke-SmokeStep connection
    }
    Invoke-SmokeStep close
    if ($Fixture) {
        $settings['http.fetchAdditionalSupport'] = $false
        $settings['http.proxySupport'] = 'off'
        [IO.File]::WriteAllText((Join-Path $profileDir 'User/settings.json'), ($settings | ConvertTo-Json))
        $prior = $env:NODE_EXTRA_CA_CERTS
        try {
            $env:NODE_EXTRA_CA_CERTS = $cert
            Start-SmokeEditor $created[0].FullName
        } finally { $env:NODE_EXTRA_CA_CERTS = $prior }
        Invoke-SmokeStep probe
        Invoke-SmokeStep loopback
        Invoke-SmokeStep close
    }
    Write-Output "$label PASS"
}
