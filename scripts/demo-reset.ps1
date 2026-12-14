param(
  [string]$EnvFile = ".env.demo"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $EnvFile)) {
  throw "Demo env file '$EnvFile' not found. Copy .env.demo.example to $EnvFile and populate explicit demo passwords."
}

$envMap = @{}
foreach ($line in Get-Content $EnvFile) {
  $trimmed = $line.Trim()
  if (-not $trimmed -or $trimmed.StartsWith("#")) { continue }
  $idx = $trimmed.IndexOf("=")
  if ($idx -gt 0) {
    $envMap[$trimmed.Substring(0, $idx).Trim()] = $trimmed.Substring($idx + 1).Trim()
  }
}

if ($envMap["VOUCHWIRE_DEMO_ENABLED"] -ne "true") {
  throw "Refusing demo reset: VOUCHWIRE_DEMO_ENABLED must be 'true' in $EnvFile."
}
if (-not $envMap["DEMO_POSTGRES_DB"] -or -not $envMap["DEMO_POSTGRES_DB"].EndsWith("_demo")) {
  throw "Refusing demo reset: DEMO_POSTGRES_DB must end with '_demo'."
}
if (-not $envMap["DEMO_USER_PASSWORD"] -or $envMap["DEMO_USER_PASSWORD"].Length -lt 12) {
  throw "Refusing demo reset: DEMO_USER_PASSWORD must be explicitly configured (min 12 characters)."
}

Write-Host "Resetting isolated demo receiver memory and PostgreSQL database '$($envMap['DEMO_POSTGRES_DB'])'..."
docker compose -f compose.demo.yaml --env-file $EnvFile exec -T demo-receiver node -e "fetch('http://127.0.0.1:8080/__reset',{method:'POST'}).catch(()=>{})" 2>$null
docker compose -f compose.demo.yaml --env-file $EnvFile run --rm -e DEMO_RESET=true -e vouchwire.demo.reset=true demo-seeder
if ($LASTEXITCODE -ne 0) {
  throw "Demo reset seeder failed with exit code $LASTEXITCODE"
}
Write-Host "Vouchwire isolated demo environment reset complete."
