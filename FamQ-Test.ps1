[CmdletBinding()]
param(
    [string]$VariablesFile,
    [switch]$Docker,
    [switch]$PrepareOnly
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$profilePath = Join-Path $PSScriptRoot '.env.famq-test'
$siteExample = Join-Path $PSScriptRoot 'londo-site-main/.env.example'
if (-not (Test-Path -LiteralPath $siteExample)) { throw 'Откройте FamQ-Test из распакованного проекта рядом с compose.yaml.' }

function New-LocalKey {
    $bytes = New-Object byte[] 32
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $random.GetBytes($bytes) } finally { $random.Dispose() }
    return [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
}

function Select-BotHostFile {
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = New-Object System.Windows.Forms.OpenFileDialog
    try {
        $dialog.Title = 'Выберите файл переменных BotHost'
        $dialog.Filter = 'Текстовые файлы (*.txt)|*.txt|Все файлы (*.*)|*.*'
        if ($dialog.ShowDialog() -ne [Windows.Forms.DialogResult]::OK) { throw 'Файл не выбран.' }
        return $dialog.FileName
    } finally { $dialog.Dispose() }
}

function Read-LoginSettings($path, $keys) {
    $values = @{}
    $lines = [IO.File]::ReadAllLines((Get-Item -LiteralPath $path).FullName)
    for ($i = 0; $i -lt $lines.Length; $i++) {
        $key = $lines[$i].Trim()
        if ($keys -cnotcontains $key) { continue }
        if ($i + 1 -ge $lines.Length) { throw "В выгрузке нет значения для $key." }
        $value = $lines[++$i].Trim()
        if ($values.ContainsKey($key) -and $values[$key] -cne $value) { throw "Два разных значения для $key." }
        $values[$key] = $value
    }
    return $values
}

$identityKeys = @('DISCORD_CLIENT_ID', 'DISCORD_GUILD_ID', 'FULL_ACCESS_DISCORD_IDS')
foreach ($line in [IO.File]::ReadAllLines($siteExample)) {
    if ($line -cmatch '^([A-Z][A-Z0-9_]*_ROLE_IDS?)=') { $identityKeys += $Matches[1] }
}
$loginKeys = $identityKeys + 'DISCORD_CLIENT_SECRET'
if (-not $VariablesFile -and -not [IO.File]::Exists($profilePath)) { $VariablesFile = Select-BotHostFile }

$lock = [IO.File]::Open("$profilePath.lock", 'OpenOrCreate', 'ReadWrite', 'None')
try {
    $prior = @{}
    if ([IO.File]::Exists($profilePath)) {
        foreach ($line in [IO.File]::ReadAllLines($profilePath)) {
            if ($line -cmatch '^([A-Z][A-Z0-9_]*)=(.*)$') { $prior[$Matches[1]] = $Matches[2] }
        }
    }
    $login = if ($VariablesFile) { Read-LoginSettings $VariablesFile $loginKeys } else { $prior }
    if ([string]$login['DISCORD_CLIENT_ID'] -notmatch '^[0-9]{17,20}$' -or
        [string]$login['DISCORD_CLIENT_SECRET'] -cnotmatch '^[A-Za-z0-9._~+/=-]+$') {
        throw 'Выгрузка должна содержать DISCORD_CLIENT_ID и DISCORD_CLIENT_SECRET. Имя и значение занимают две соседние строки.'
    }
    $settings = [ordered]@{
        FAMQ_SITE_ENV_FILE = '.env.famq-test'
        FAMQ_APPLICATION_MEMBERSHIP = 'oauth'
        NEXT_PUBLIC_APP_URL = 'http://localhost:3000'
        PUBLIC_SITE_URL = 'http://localhost:3000'
        LONDO_SITE_URL = 'http://127.0.0.1:3000'
        LONDO_BOT_INTERNAL_URL = 'http://127.0.0.1:3101'
        DISCORD_BOT_TOKEN = ''
        DISCORD_CLIENT_SECRET = $login['DISCORD_CLIENT_SECRET']
    }
    foreach ($name in $identityKeys) {
        $value = [string]$login[$name]
        if ($value) {
            $ids = @($value.Split(',') | ForEach-Object { $_.Trim() })
            if (($name -notlike '*_IDS' -and $ids.Count -ne 1) -or @($ids | Where-Object { $_ -notmatch '^[0-9]{17,20}$' }).Count) {
                throw "Проверьте Discord ID в $name."
            }
            $value = $ids -join ','
        }
        $settings[$name] = $value
    }
    foreach ($name in @('AUTH_SECRET', 'STAFF_PIN_PEPPER', 'DISCORD_OAUTH_ENCRYPTION_KEY', 'LONDO_BOT_TO_SITE_SECRET', 'LONDO_SITE_TO_BOT_SECRET', 'LONDO_ACCESS_SYNC_SECRET')) {
        if (-not $prior.ContainsKey($name)) { $settings[$name] = New-LocalKey }
        elseif ($prior[$name] -cmatch '^[a-fA-F0-9]{64}$') { $settings[$name] = $prior[$name] }
        else { throw "Проверьте сохранённый ключ $name в .env.famq-test." }
    }
    $content = ($settings.GetEnumerator() | ForEach-Object { $_.Key + '=' + $_.Value }) -join "`n"
    $temp = "$profilePath.$([Guid]::NewGuid().ToString('N')).tmp"
    try {
        [IO.File]::WriteAllText($temp, $content + "`n", (New-Object Text.UTF8Encoding($false)))
        if ([IO.File]::Exists($profilePath)) {
            [IO.File]::Replace($temp, $profilePath, [System.Management.Automation.Language.NullString]::Value)
        } else { [IO.File]::Move($temp, $profilePath) }
    } finally { if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) } }
} finally { $lock.Dispose() }

Write-Host "Локальный вход: http://localhost:3000/api/auth/discord"
Write-Host "Discord Developer Portal: https://discord.com/developers/applications/$($settings['DISCORD_CLIENT_ID'])/oauth2"
Write-Host "В OAuth2 / Redirects нужен адрес http://localhost:3000/api/auth/discord/callback"
if (-not $settings['DISCORD_GUILD_ID']) { Write-Host "Для заявок добавьте DISCORD_GUILD_ID и ID сервера на следующей строке в TXT, затем импортируйте его ещё раз." }
if ($PrepareOnly) { return }

if ($Docker) {
    $env:FAMQ_SITE_ENV_FILE = '.env.famq-test'
    & docker compose --env-file .env.famq-test -p famq-test up --build -d --wait
    if ($LASTEXITCODE -ne 0) { throw 'Docker не запустил сайт. Для запуска с Node.js и PostgreSQL откройте FamQ-Test.cmd без параметров.' }
    Write-Host 'Сайт готов: http://localhost:3000'
    return
}

$node = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $node) { throw 'Установите Node.js 24 и PostgreSQL 16, затем откройте FamQ-Test.cmd снова.' }
& $node.Source -e 'process.exit(parseInt(process.versions.node, 10) >= 24 ? 0 : 1)'
if ($LASTEXITCODE -ne 0) { throw 'Для локального запуска нужен Node.js 24 или новее.' }
if (-not (Test-Path -LiteralPath 'node_modules/next/package.json') -or -not (Test-Path -LiteralPath 'node_modules/prisma/package.json')) {
    & npm.cmd ci
    if ($LASTEXITCODE -ne 0) { throw 'Не удалось установить зависимости npm.' }
}

$credential = Get-Credential -UserName postgres -Message 'Пароль локального PostgreSQL для тестовой базы famq_test'
if ($null -eq $credential) { throw 'Запуск отменён.' }
$user = [Uri]::EscapeDataString($credential.UserName)
$password = [Uri]::EscapeDataString($credential.GetNetworkCredential().Password)
$env:DATABASE_URL = "postgresql://${user}:${password}@127.0.0.1:5432/famq_test"
foreach ($item in $settings.GetEnumerator()) { [Environment]::SetEnvironmentVariable($item.Key, $item.Value, 'Process') }
$env:LONDO_ENV_FILE = $profilePath
$env:LONDO_SITE_HOST = '127.0.0.1'
$env:PORT = '3000'
& $node.Source main.mjs --dev --site-only
exit $LASTEXITCODE
