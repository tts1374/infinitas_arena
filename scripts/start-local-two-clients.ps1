param(
  [ValidateRange(2, 4)]
  [int]$ClientCount = 2,
  [switch]$SkipWorker,
  [switch]$SkipFrontend,
  [string]$RuntimeRoot = "testdata/runtime",
  [string]$CargoTargetRoot = "",
  [switch]$E2E,
  [string]$Scenario = "manual",
  [ValidateRange(1, 5)]
  [int]$E2EMatchCount = 1,
  [string]$RoomId = "",
  [string]$JoinCode = "",
  [string]$ApiBaseUrl = "http://127.0.0.1:8787",
  [ValidateSet("NORMAL", "HOST_EVENT")]
  [string]$RoomKind = "NORMAL",
  [ValidateRange(1, 10)]
  [int]$EventRoundCount = 2,
  [switch]$EventDisconnectHost
)

$ErrorActionPreference = "Stop"

if ($E2E -and $ClientCount -ne 2) {
  throw "E2E mode currently requires -ClientCount 2."
}

function Ensure-Directory([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) {
    New-Item -ItemType Directory -Path $Path -Force | Out-Null
  }
}

function Write-Utf8NoBomFile([string]$Path, [string]$Content) {
  $directory = Split-Path -Parent $Path
  if ($directory) {
    Ensure-Directory $directory
  }

  $encoding = [System.Text.UTF8Encoding]::new($false)
  $normalized = $Content -replace "`r?`n", "`n"
  [System.IO.File]::WriteAllText($Path, $normalized, $encoding)
}

function Test-PortOpen([int]$Port) {
  $client = [System.Net.Sockets.TcpClient]::new()
  try {
    $asyncResult = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
    if (-not $asyncResult.AsyncWaitHandle.WaitOne(500)) {
      return $false
    }

    $client.EndConnect($asyncResult)
    return $true
  } catch {
    return $false
  } finally {
    $client.Dispose()
  }
}

function Wait-PortOpen([int]$Port, [string]$Label, [int]$TimeoutSeconds = 60) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if (Test-PortOpen $Port) {
      return
    }

    Start-Sleep -Milliseconds 500
  }

  throw "$Label did not open port $Port within $TimeoutSeconds seconds."
}

function Start-LoggedPowerShell(
  [string]$Title,
  [string]$WorkingDirectory,
  [string]$Command,
  [string]$LogPath,
  [hashtable]$EnvVars = @{}
) {
  $titleLiteral = $Title.Replace("'", "''")
  $workingLiteral = $WorkingDirectory.Replace("'", "''")
  $logLiteral = $LogPath.Replace("'", "''")
  $commandLiteral = $Command.Replace("'", "''")
  $launcherPath = [System.IO.Path]::ChangeExtension($LogPath, ".launcher.ps1")

  $envLines = @(
    foreach ($entry in $EnvVars.GetEnumerator() | Sort-Object Key) {
      $valueLiteral = [string]$entry.Value
      $valueLiteral = $valueLiteral.Replace("'", "''")
      "`$env:$($entry.Key) = '$valueLiteral'"
    }
  )

  $debugEnvCleanupLines = @(
    "Remove-Item Env:NODE_OPTIONS -ErrorAction SilentlyContinue"
    "Remove-Item Env:VSCODE_INSPECTOR_OPTIONS -ErrorAction SilentlyContinue"
  )

  $scriptLines = @(
    "`$ErrorActionPreference = 'Stop'"
    "`$Host.UI.RawUI.WindowTitle = '$titleLiteral'"
    "Set-Location '$workingLiteral'"
    $debugEnvCleanupLines
    $envLines
    "& { $commandLiteral } 2>&1 | Tee-Object -FilePath '$logLiteral'"
  )

  if (-not (Test-Path -LiteralPath $LogPath)) {
    Write-Utf8NoBomFile $LogPath ""
  }

  Write-Utf8NoBomFile $launcherPath (($scriptLines -join "`n") + "`n")
  $pwshCommand = Get-Command pwsh -ErrorAction SilentlyContinue
  $shellExe = if ($pwshCommand) { $pwshCommand.Source } else { "powershell" }
  return Start-Process -FilePath $shellExe -WindowStyle Hidden -ArgumentList "-NoExit", "-ExecutionPolicy", "Bypass", "-File", $launcherPath -PassThru
}

function Get-ClientId([int]$Index, [bool]$E2EMode) {
  if (-not $E2EMode) {
    return "p$Index"
  }

  switch ($Index) {
    1 { return "client-a" }
    2 { return "client-b" }
    3 { return "client-c" }
    4 { return "client-d" }
    default { return "client-$Index" }
  }
}

function Get-ClientRole([int]$Index, [bool]$E2EMode) {
  if (-not $E2EMode) {
    return ""
  }

  if ($Index -eq 1) {
    return "host"
  }

  return "guest"
}

function New-ClientSpec([int]$Index, [string]$RuntimeRootPath, [string]$ConfigRootPath, [string]$CargoTargetRootPath) {
  $id = Get-ClientId -Index $Index -E2EMode ([bool]$E2E)
  $role = Get-ClientRole -Index $Index -E2EMode ([bool]$E2E)
  $label = if ($E2E) { "E2E $id" } else { "Local P$Index" }
  $displayName = if ($E2E) { "E2E$Index" } else { "Local$Index" }
  $playerId = if ($E2E) { "e2e-$id" } else { "local-p$Index" }

  $runtimeDir = Join-Path $RuntimeRootPath "runtime\$id"
  $logDir = Join-Path $RuntimeRootPath "logs\$id"

  foreach ($path in @($runtimeDir, $logDir)) {
    Ensure-Directory $path
  }

  $dakenPort = if ($E2E) { 18767 + $Index } else { 8769 }

  [pscustomobject]@{
    Id = $id
    Role = $role
    Label = $label
    DisplayName = $displayName
    PlayerId = $playerId
    WindowTitle = "INFINITAS ARENA Client ($label)"
    RuntimeDir = $runtimeDir
    LogDir = $logDir
    DakenCounterV3Port = $dakenPort
    CargoTargetDir = if ([string]::IsNullOrWhiteSpace($CargoTargetRootPath)) {
      Join-Path $RuntimeRootPath "cargo-target\$id"
    } else {
      Join-Path $CargoTargetRootPath $id
    }
    ConfigPath = Join-Path $ConfigRootPath "$id.tauri.dev.json"
    LogPath = Join-Path $logDir "$id-tauri.log"
  }
}

function Build-QueryString([pscustomobject]$Spec) {
  $queryParams = [ordered]@{
    instance = $Spec.Id
    label = $Spec.Label
    name = $Spec.DisplayName
    playerId = $Spec.PlayerId
    api = $ApiBaseUrl
  }

  $queryParams["dakenCounterV3Port"] = $Spec.DakenCounterV3Port

  if ($E2E) {
    $queryParams["INF_ARENA_E2E"] = "1"
    $queryParams["INF_ARENA_PROFILE"] = $Spec.Id
    $queryParams["INF_ARENA_ROLE"] = $Spec.Role
    $queryParams["INF_ARENA_E2E_MATCH_COUNT"] = [string]$E2EMatchCount
    $queryParams["INF_ARENA_RUNTIME_DIR"] = $Spec.RuntimeDir
    $queryParams["INF_ARENA_LOG_DIR"] = $Spec.LogDir
    $queryParams["INF_ARENA_E2E_SCENARIO"] = $Scenario
    $queryParams["INF_ARENA_E2E_ROOM_KIND"] = $RoomKind
    $queryParams["e2eEventRoundCount"] = [string]$EventRoundCount
    if ($EventDisconnectHost) {
      $queryParams["e2eEventDisconnectHost"] = "1"
    }
    if (-not [string]::IsNullOrWhiteSpace($RoomId)) {
      $queryParams["INF_ARENA_ROOM_ID"] = $RoomId.Trim()
    }
    if (-not [string]::IsNullOrWhiteSpace($JoinCode)) {
      $queryParams["INF_ARENA_JOIN_CODE"] = $JoinCode.Trim()
    }
  }

  $encoded = foreach ($entry in $queryParams.GetEnumerator()) {
    $key = [System.Uri]::EscapeDataString([string]$entry.Key)
    $value = [System.Uri]::EscapeDataString([string]$entry.Value)
    "$key=$value"
  }

  return "?" + ($encoded -join "&")
}

function Write-TauriDevConfig([pscustomobject]$Spec) {
  $identifierSuffix = ([string]$Spec.Id).ToLowerInvariant()
  $identifierSuffix = ($identifierSuffix -replace "[^a-z0-9\-]", "-").Trim("-")
  if ([string]::IsNullOrWhiteSpace($identifierSuffix)) {
    $identifierSuffix = "client"
  }

  $config = [ordered]@{
    identifier = "com.infinitas.arena.client.local.$identifierSuffix"
    build = [ordered]@{
      beforeDevCommand = "cmd /c exit 0"
      devUrl = "http://localhost:1420$(Build-QueryString $Spec)"
    }
    app = [ordered]@{
      windows = @(
        [ordered]@{
          label = "main"
          title = $Spec.WindowTitle
          width = 1280
          height = 900
          minWidth = if ($E2E -and $RoomKind -eq "HOST_EVENT") { 305 } else { 1024 }
          minHeight = 720
          resizable = $true
        }
      )
    }
  }

  Write-Utf8NoBomFile $Spec.ConfigPath (($config | ConvertTo-Json -Depth 8) + "`n")
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$clientRoot = Join-Path $repoRoot "apps\client"
$runtimeRootPath = if ([System.IO.Path]::IsPathRooted($RuntimeRoot)) {
  $RuntimeRoot
} else {
  Join-Path $repoRoot $RuntimeRoot
}
Ensure-Directory $runtimeRootPath
$runtimeRootPath = (Resolve-Path -LiteralPath $runtimeRootPath).Path
$cargoTargetRootPath = if ([string]::IsNullOrWhiteSpace($CargoTargetRoot)) {
  ""
} elseif ([System.IO.Path]::IsPathRooted($CargoTargetRoot)) {
  $CargoTargetRoot
} else {
  Join-Path $repoRoot $CargoTargetRoot
}
$logRoot = Join-Path $runtimeRootPath "logs"
$configRoot = Join-Path $runtimeRootPath "tauri-config"

Ensure-Directory $logRoot
Ensure-Directory $configRoot

$workerLog = Join-Path $logRoot "worker.log"
$frontendLog = Join-Path $logRoot "client-dev.log"
$clients = @(1..$ClientCount | ForEach-Object { New-ClientSpec -Index $_ -RuntimeRootPath $runtimeRootPath -ConfigRootPath $configRoot -CargoTargetRootPath $cargoTargetRootPath })

foreach ($client in $clients) {
  Ensure-Directory $client.CargoTargetDir
  Ensure-Directory $client.LogDir
  Write-TauriDevConfig $client
}

if (-not $SkipWorker -and -not (Test-PortOpen 8787)) {
  $null = Start-LoggedPowerShell `
    -Title "INFINITAS Worker Dev" `
    -WorkingDirectory $repoRoot `
    -Command "npm --workspace @infinitas/worker run dev" `
    -LogPath $workerLog
  Wait-PortOpen -Port 8787 -Label "Worker Dev"
}

if (-not $SkipFrontend -and -not (Test-PortOpen 1420)) {
  $null = Start-LoggedPowerShell `
    -Title "INFINITAS Client Dev Server" `
    -WorkingDirectory $repoRoot `
    -Command "npm --workspace @infinitas/client run dev" `
    -LogPath $frontendLog
  Wait-PortOpen -Port 1420 -Label "Client Dev Server"
}

$clientLauncherIds = @()
$launcherRegistry = Join-Path $runtimeRootPath "client-launchers.json"
function Register-Launchers {
  Write-Utf8NoBomFile -Path $launcherRegistry -Content ((@{ process_ids = $clientLauncherIds } | ConvertTo-Json -Depth 3) + "`n")
}
if ($E2E) {
  foreach ($client in $clients) {
    if (Test-PortOpen $client.DakenCounterV3Port) {
      throw "打鍵カウンタv3 mock port $($client.DakenCounterV3Port) is already in use."
    }
  }
  foreach ($client in $clients) {
    $controlFile = Join-Path $client.RuntimeDir "daken-control.json"
    $mockLog = Join-Path $client.LogDir "daken-mock.log"
    $mock = Start-LoggedPowerShell -Title "打鍵カウンタv3 mock ($($client.Id))" -WorkingDirectory $repoRoot `
      -Command "& ./scripts/start-daken-counter-v3-mock.ps1 -Port $($client.DakenCounterV3Port) -ControlFile `"$controlFile`" -LogPath `"$mockLog`"" `
      -LogPath (Join-Path $client.LogDir "daken-mock-launcher.log")
    $clientLauncherIds += $mock.Id
    Register-Launchers
    Wait-PortOpen -Port $client.DakenCounterV3Port -Label "打鍵カウンタv3 mock ($($client.Id))"
  }
}
foreach ($client in $clients) {
  $envVars = @{
    INFINITAS_INSTANCE_ID = $client.Id
    CARGO_TARGET_DIR = $client.CargoTargetDir
    INF_ARENA_DISABLE_DEEP_LINK_REGISTER = "1"
  }
  if ($E2E) {
    $envVars["INF_ARENA_E2E"] = "1"
  }

  $launcher = Start-LoggedPowerShell `
    -Title $client.WindowTitle `
    -WorkingDirectory $clientRoot `
    -Command "npm exec -- tauri dev --config `"$($client.ConfigPath)`" --no-dev-server-wait" `
    -LogPath $client.LogPath `
    -EnvVars $envVars
  $clientLauncherIds += $launcher.Id
  Register-Launchers
}

Write-Host "Started $ClientCount local client instance(s)." -ForegroundColor Green
Write-Host "Runtime root: $runtimeRootPath"
Write-Host ""
Write-Host "Client summary:" -ForegroundColor Cyan
foreach ($client in $clients) {
  Write-Host "- id=$($client.Id) port=$($client.DakenCounterV3Port) role=$($client.Role) runtime=$($client.RuntimeDir) log=$($client.LogDir)"
}
