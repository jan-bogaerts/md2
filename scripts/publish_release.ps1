# Requires GitHub CLI (`gh`) installed and authenticated with `gh auth login`.
# The authenticated account needs permission to push tags and create releases on origin.

$ErrorActionPreference = 'Stop'

$repositoryRoot = Split-Path -Parent $PSScriptRoot
$manifestPath = Join-Path $repositoryRoot 'desktop/package.json'
$utf8 = New-Object System.Text.UTF8Encoding($false, $true)
$manifest = [System.IO.File]::ReadAllText($manifestPath, $utf8) | ConvertFrom-Json
$version = $manifest.version
if ($null -eq $version -or $version -isnot [string] -or $version.Length -eq 0) {
    throw "Missing version in $manifestPath"
}

$tag = "v$version"
$notesPath = Join-Path $repositoryRoot "design/releases/$version/release_notes.md"
$installerPath = Join-Path $repositoryRoot "release/MD2-Setup-$version-x64.exe"

if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
    throw 'GitHub CLI (gh) is missing. Install gh and run gh auth login.'
}
if (-not (Test-Path -LiteralPath $notesPath -PathType Leaf)) {
    throw "Release notes file missing: $notesPath"
}
if (-not (Test-Path -LiteralPath $installerPath -PathType Leaf)) {
    throw "Installer file missing: $installerPath"
}

& gh auth status --active | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'GitHub CLI authentication failed. Run gh auth login and retry.' }

$tagRef = "refs/tags/$tag"
$localTagObject = & git tag --list '--format=%(objectname)' $tag
if ($LASTEXITCODE -ne 0) { throw "Checking local tag failed: $tag" }

$remoteTagLine = & git ls-remote --refs --tags origin $tagRef
if ($LASTEXITCODE -ne 0) { throw "Checking origin tag failed: $tagRef" }
if ($remoteTagLine) {
    $remoteTagObject = ($remoteTagLine -split "`t")[0]
    if (-not $localTagObject) {
        throw "Tag $tag exists only on origin. Verify the release commit, then run git fetch origin ${tagRef}:$tagRef and retry."
    }
    if ($localTagObject -cne $remoteTagObject) {
        throw "Tag $tag differs between local ($localTagObject) and origin ($remoteTagObject)."
    }
}

$notes = [System.IO.File]::ReadAllText($notesPath, $utf8)
$frontmatterPattern = '\A---[ \t]*\r?\n.*?^---[ \t]*(?:\r?\n|\z)'
$releaseNotes = [regex]::Replace($notes, $frontmatterPattern, '', 'Singleline, Multiline').Trim()
if ($notes -match '\A---(?:\r?\n|\z)' -and $releaseNotes -ceq $notes.Trim()) {
    throw "Release notes frontmatter is not closed: $notesPath"
}
if ($releaseNotes.Length -eq 0) { throw "Release notes are empty: $notesPath" }

$releaseRows = @(& gh api 'repos/{owner}/{repo}/releases?per_page=100' --paginate --jq '.[] | {tag_name, draft, html_url, assets}')
if ($LASTEXITCODE -ne 0) { throw "Checking GitHub release failed: $tag" }
$matchingReleases = @($releaseRows | ForEach-Object { ConvertFrom-Json -InputObject $_ } | Where-Object { $_.tag_name -ceq $tag })
if ($matchingReleases.Count -gt 1) { throw "Multiple GitHub releases use tag $tag. Resolve the duplicate releases before retrying." }
$existingRelease = $matchingReleases | Select-Object -First 1
if ($existingRelease -and -not $remoteTagLine) { throw "GitHub release $tag exists but its tag is missing from origin." }
if ($existingRelease -and -not $existingRelease.draft) {
    Write-Output $existingRelease.html_url
    return
}

if (-not $localTagObject) {
    & git tag -a $tag -m "MD² $version" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Creating annotated tag failed: git tag -a $tag" }
}

if (-not $remoteTagLine) {
    & git push origin $tagRef | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Pushing tag failed: git push origin $tag" }
}

if (-not $existingRelease) {
    $notesFile = [System.IO.Path]::GetTempFileName()
    try {
        [System.IO.File]::WriteAllText($notesFile, $releaseNotes, $utf8)
        & gh release create $tag $installerPath --title $version --notes-file $notesFile --verify-tag --draft | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Creating draft release failed: $tag. Fix the reported error, then rerun to resume." }
    } finally {
        Remove-Item -LiteralPath $notesFile -Force
    }
} else {
    $installer = Get-Item -LiteralPath $installerPath
    $existingAsset = $existingRelease.assets | Where-Object { $_.name -ceq $installer.Name } | Select-Object -First 1
    if (-not $existingAsset) {
        & gh release upload $tag $installerPath | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Uploading installer failed: $tag. Fix the reported error, then rerun to resume." }
    } elseif ($existingAsset.state -cne 'uploaded' -or $existingAsset.size -ne $installer.Length) {
        throw "Draft $tag contains an incomplete or mismatched installer. Inspect the draft asset before retrying: $($installer.Name)"
    }
}

& gh release edit $tag --draft=false | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Publishing release failed: $tag. Fix the reported error, then rerun to resume." }

$releaseUrl = & gh release view $tag --json url --jq .url
if ($LASTEXITCODE -ne 0) { throw "Reading release URL failed: gh release view $tag" }
Write-Output $releaseUrl
