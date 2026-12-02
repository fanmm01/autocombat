<#
.SYNOPSIS
    构建发布包并提交推送至 GitHub (origin) 与 Gitee (gitee)。
.EXAMPLE
    .\scripts\operations\release_and_push.ps1 -Version 0.9.1
    .\scripts\operations\release_and_push.ps1 -SkipBuild -Remote gitee
#>
[CmdletBinding()]
param(
    [string]$Version = "",
    [string]$CommitMessage = "",
    [switch]$SkipBuild,
    [switch]$SkipFrontendBuild,
    [switch]$SkipGitHub,
    [switch]$SkipGitee,
    [switch]$NoTag
)

$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Push-Location $Root

try {
    $versionFile = Join-Path $Root "VERSION"
    if ($Version) {
        $Version = $Version.Trim()
        [System.IO.File]::WriteAllText($versionFile, $Version, [System.Text.UTF8Encoding]::new($false))

        $readmePath = Join-Path $Root "README.md"
        if (Test-Path $readmePath) {
            $readme = Get-Content -Path $readmePath -Raw -Encoding UTF8
            $readme = [regex]::Replace($readme, '(?m)^> \*\*当前版本\*\*：`v[^`]+`', "> **当前版本**：``v$Version``")
            [System.IO.File]::WriteAllText($readmePath, $readme, [System.Text.UTF8Encoding]::new($false))
        }

        $releaseReadmePath = Join-Path $Root "docs\RELEASE_README.md"
        if (Test-Path $releaseReadmePath) {
            $relReadme = Get-Content -Path $releaseReadmePath -Raw -Encoding UTF8
            $relReadme = [regex]::Replace($relReadme, '(?m)^# autocombat [^\s·]+', "# autocombat $Version")
            [System.IO.File]::WriteAllText($releaseReadmePath, $relReadme, [System.Text.UTF8Encoding]::new($false))
        }
    }

    $currentVersion = (Get-Content -Path $versionFile -Raw -Encoding UTF8).Trim()
    if (-not $currentVersion) {
        throw "VERSION file is empty."
    }

    if (-not $SkipBuild) {
        $buildArgs = @("scripts/build_release.py")
        if ($SkipFrontendBuild) {
            $buildArgs += "--skip-frontend-build"
        }
        Write-Host "[1/3] Building release package $currentVersion..." -ForegroundColor Cyan
        & python @buildArgs
        if ($LASTEXITCODE -ne 0) {
            throw "build_release.py failed with exit code $LASTEXITCODE"
        }
    }

    $branch = (& git branch --show-current).Trim()
    if (-not $branch) {
        $branch = "main"
    }

    Write-Host "[2/3] Staging and committing changes..." -ForegroundColor Cyan
    & git add -A
    $hasStaged = (& git diff --cached --name-only)
    if ($hasStaged) {
        $msg = if ($CommitMessage) { $CommitMessage } else { "Release $currentVersion" }
        & git commit -m $msg
        if ($LASTEXITCODE -ne 0) {
            throw "git commit failed with exit code $LASTEXITCODE"
        }
    } else {
        Write-Host "No staged changes to commit." -ForegroundColor Yellow
    }

    if (-not $NoTag) {
        $existingTag = (& git tag -l $currentVersion)
        if (-not $existingTag) {
            & git tag $currentVersion
            if ($LASTEXITCODE -ne 0) {
                throw "git tag failed with exit code $LASTEXITCODE"
            }
        }
    }

    $pushRefs = @($branch)
    if (-not $NoTag) {
        $pushRefs += $currentVersion
    }

    Write-Host "[3/3] Pushing to remotes..." -ForegroundColor Cyan
    $env:GIT_TERMINAL_PROMPT = "0"
    # if (-not $SkipGitHub) {
    #     Write-Host "-> Pushing to origin (GitHub)..." -ForegroundColor DarkCyan
    #     & git push origin @pushRefs
    #     if ($LASTEXITCODE -ne 0) {
    #         throw "git push origin failed with exit code $LASTEXITCODE"
    #     }
    # }

    if (-not $SkipGitee) {
        Write-Host "-> Pushing to gitee (Gitee)..." -ForegroundColor DarkCyan
        & git -c http.postBuffer=524288000 -c http.version=HTTP/1.1 push gitee @pushRefs
        if ($LASTEXITCODE -ne 0) {
            throw "git push gitee failed with exit code $LASTEXITCODE"
        }
    }

    Write-Host "Done: $currentVersion built and pushed." -ForegroundColor Green
}
finally {
    Pop-Location
}
