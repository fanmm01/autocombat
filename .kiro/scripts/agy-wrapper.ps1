# agy-wrapper.ps1 - Default continues same session, input /clear to reset session
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$SessionFile = Join-Path $env:TEMP "agy_autocombat_session.txt"
$Prompt = ($args -join " ").Trim()

if (-not $Prompt) {
    Write-Error 'Usage: .\agy-wrapper.ps1 "your instruction" or .\agy-wrapper.ps1 /clear'
    exit 1
}

# 1. Handle /clear (supports both standalone /clear and "/clear new task", including multiline)
if ($Prompt -eq "/clear") {
    Remove-Item $SessionFile -ErrorAction SilentlyContinue
    Write-Output "Session cleared, next run will start a new conversation."
    exit 0
}
elseif ($Prompt -match '(?s)^/clear\s+(.+)$') {
    Remove-Item $SessionFile -ErrorAction SilentlyContinue
    $Prompt = $Matches[1]
}

# 2. Assemble agy arguments
$agyArgs = @(
    "-p", $Prompt,
    "--output-format", "json",
    "--mode", "auto"
)

if (Test-Path $SessionFile) {
    $rawSid = Get-Content $SessionFile -Raw -ErrorAction SilentlyContinue
    if ($null -ne $rawSid) {
        $sid = $rawSid.Trim()
        if ($sid) {
            $agyArgs += @("--conversation", $sid)
        }
    }
}

# 3. Execute and parse response (keep stdout pure JSON; let stderr pass through cleanly)
try {
    $raw = & agy @agyArgs
    $exitCode = $LASTEXITCODE
    if (-not $raw) {
        exit $(if ($exitCode) { $exitCode } else { 1 })
    }

    $jsonOutput = ($raw -join "`n").Trim()
    $res = $jsonOutput | ConvertFrom-Json

    if ($res.conversation_id) {
        Set-Content -Path $SessionFile -Value $res.conversation_id -NoNewline -Encoding UTF8
    }

    if ($res.status -eq "SUCCESS") {
        Write-Output $res.response
    } else {
        Write-Error "Execution failed ($($res.status)): $($res.error)"
        exit $(if ($exitCode) { $exitCode } else { 1 })
    }
} catch {
    Write-Error "Error: $_"
    exit 1
}
