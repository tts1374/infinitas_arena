$script:DakenE2ESession = [Guid]::NewGuid().ToString('N')
$script:DakenE2ESequence = 1

function Write-DakenCounterV3Payload(
  [string]$ControlFilePath,
  [string]$Title,
  [string]$PlayStyle,
  [string]$Difficulty,
  [int]$Score,
  [int]$Misscount,
  [string]$FixtureArchiveDir
) {
  $script:DakenE2ESequence++
  $payload = @{
    version = 1; type = 'result'; session_id = $script:DakenE2ESession
    play_id = [Guid]::NewGuid().ToString('N'); sequence = $script:DakenE2ESequence
    timestamp_ms = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    data = @{
      status = 'confirmed'; confirmation_sequence = $script:DakenE2ESequence
      music = @{ title = $Title; style = $PlayStyle; difficulty = $Difficulty; source = 'result'; level = $null; notes = $null }
      ex_score = $Score; bp = $Misscount; lamp = 'hard'; dead = $false
      judge = $null; option = $null; previous = $null; chart_changed = $null
    }
  }

  $temporary = "$ControlFilePath.tmp"
  [IO.File]::WriteAllText($temporary, ($payload | ConvertTo-Json -Depth 5 -Compress), [Text.UTF8Encoding]::new($false))
  Move-Item -LiteralPath $temporary -Destination $ControlFilePath -Force
  if ($FixtureArchiveDir) {
    New-Item -ItemType Directory -Path $FixtureArchiveDir -Force | Out-Null
    Copy-Item -LiteralPath $ControlFilePath -Destination (Join-Path $FixtureArchiveDir "daken-api-result.json")
  }
}
