param(
  [Parameter(Mandatory = $true)]
  [string]$Version,

  [Parameter(Mandatory = $true)]
  [string]$Repository,

  [Parameter(Mandatory = $true)]
  [string]$LatestManifestUrl
)

$ErrorActionPreference = "Stop"
$stableVersionPattern = '(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)'
if ($Version -cnotmatch "^$stableVersionPattern$") {
  throw "A stable x.y.z version is required: $Version"
}

$response = gh api "repos/$Repository/releases/latest"
if ($LASTEXITCODE -ne 0) {
  throw "Failed to resolve the latest public GitHub Release."
}
$published = $response | ConvertFrom-Json
if ($published.tag_name -cnotmatch "^v$stableVersionPattern$" -or $published.draft -or $published.prerelease) {
  throw "The latest public GitHub Release must have a stable vX.Y.Z tag."
}

$publishedVersion = $published.tag_name.Substring(1)
if ($published.assets.name -ccontains "latest.json") {
  $content = (Invoke-WebRequest -Uri $LatestManifestUrl -TimeoutSec 30).Content
  if ($content -is [byte[]]) {
    $content = [System.Text.Encoding]::UTF8.GetString($content)
  }
  $manifest = $content | ConvertFrom-Json
  if ($manifest.version -cne $publishedVersion) {
    throw "GitHub latest.json version does not match the latest release tag $($published.tag_name)."
  }
} elseif ($published.tag_name -ceq "v2.0.1") {
  Write-Host "GitHub Release v2.0.1 predates the latest.json asset. Comparing against the public tag."
} else {
  throw "latest.json is missing from the latest GitHub Release: $($published.tag_name)"
}

if ([Version]$Version -le [Version]$publishedVersion) {
  throw "Release version '$Version' must be newer than the published GitHub Release '$publishedVersion'."
}
Write-Host "Release version progression check passed. release=$Version published_latest=$publishedVersion"
