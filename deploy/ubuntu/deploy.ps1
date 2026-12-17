[CmdletBinding()]
param(
    [string]$Target = 'root@47.242.170.178',
    [string]$Site = '',
    [string]$IdentityFile = '',
    [switch]$PackOnly,
    [switch]$Upload
)
$ErrorActionPreference = 'Stop'
if ($Target -notmatch '^[A-Za-z0-9_][A-Za-z0-9_.-]*@[A-Za-z0-9][A-Za-z0-9.-]*$') { throw 'Expected user@hostname' }
if ($Site -and $Site -notmatch '^https?://[a-zA-Z0-9.-]+$') { throw 'Invalid -Site' }
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$archive = Join-Path (Split-Path $root -Parent) 'phone-stack.zip'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$previous = [Console]::OutputEncoding
Push-Location -LiteralPath $root
try {
    [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    $tracked = git -c core.quotePath=false ls-files -- app assets components custom-apps lib public scripts styles supabase/functions tools/weixin-local-assistant workers/proactive docs/personal-push-supabase.sql
    if ($LASTEXITCODE) { throw 'Run this script from the Windows Git checkout.' }
    $added = @('lib/ebbingflow.ts','lib/service-defaults.ts','lib/uuid.ts','lib/heartbeat/cloud.ts','components/settings/ebbingflow-settings.tsx','scripts/test-ebb-cloud.mjs',
        'server/heartbeat-daemon/poll.mjs','server/heartbeat-daemon/xhs.mjs','server/heartbeat-daemon/server.mjs','server/heartbeat-daemon/policy.mjs','server/heartbeat-daemon/README.md',
        'deploy/ubuntu/deploy.ps1','deploy/ubuntu/Caddyfile','deploy/ubuntu/compose.yaml','deploy/ubuntu/Dockerfile','deploy/ubuntu/install.sh','deploy/ubuntu/README.md',
        '.dockerignore','.env.production','package.json','package-lock.json','next.config.mjs','next-env.d.ts','postcss.config.mjs','tsconfig.json','middleware.ts','LICENSE','NOTICE','data/.gitkeep')
    $files = ($tracked + $added) | Sort-Object -Unique -CaseSensitive
    if ($files -match '(^|/)(node_modules/|\.dev\.vars$|\.env$|\.env\.local$|heartbeat\.json$)|\.(pem|key|pfx|keystore)$') { throw 'Unexpected private file.' }
    if (((Get-Content .env.production) | Where-Object { $_ -notmatch '^\s*(#.*|NEXT_PUBLIC_SELF_HOSTED_MODE=true)?\s*$' })) { throw 'Unexpected .env.production, check secrets.' }
    $temp = $archive + [Guid]::NewGuid().ToString('N') + '.tmp'
    $zip = [IO.Compression.ZipFile]::Open($temp,[IO.Compression.ZipArchiveMode]::Create,[Text.Encoding]::UTF8)
    try {
        foreach ($item in $files) {
            $source = Join-Path $root $item
            if (!(Test-Path -LiteralPath $source -PathType Leaf)) { throw "Missing file: $item" }
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$source,$item,[IO.Compression.CompressionLevel]::Fastest)
        }
    } finally { $zip.Dispose() }
    Move-Item -LiteralPath $temp -Destination $archive -Force
    $sha = (Get-FileHash -Algorithm SHA256 -LiteralPath $archive).Hash.ToLowerInvariant()
    Write-Host "Archive: $archive  SHA256: $sha"
    if ($PackOnly -or !$Upload) { return }
    $options = @()
    if ($IdentityFile) { $options = @('-i',(Resolve-Path -LiteralPath $IdentityFile).Path) }
    $release = 'phone-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
    scp.exe @options $archive ($Target + ':' + $release + '.zip')
    if ($LASTEXITCODE) { throw 'Upload failed.' }
    $remote = "set -e; echo '$sha  $release.zip' | sha256sum -c -; mkdir -m 700 $release; python3 -m zipfile -e $release.zip $release; cd $release; sed -i 's/\r$//' deploy/ubuntu/install.sh; sudo bash deploy/ubuntu/install.sh $Site"
    ssh.exe -t @options $Target $remote
    if ($LASTEXITCODE) { throw 'Installation failed. Review the output above.' }
} finally {
    Pop-Location
    [Console]::OutputEncoding = $previous
    if ($temp -and (Test-Path -LiteralPath $temp)) { Remove-Item -LiteralPath $temp }
}
