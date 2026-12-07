$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host "=== VYAJ INFINITY X v2.2.1 Audited - Full Release Verification ===" -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error "Node.js 22+ required."
    exit 1
}

$nodeVer = node -v
Write-Host "Node version: $nodeVer"

if (Test-Path "package-lock.json") {
    Write-Host "[1/5] npm ci --ignore-scripts"
    npm ci --ignore-scripts
} else {
    Write-Host "[1/5] npm install --ignore-scripts"
    npm install --ignore-scripts
}

Write-Host "[2/5] TypeScript strict check"
npm run typecheck

Write-Host "[3/5] ESLint check"
npm run lint

Write-Host "[4/5] Vitest full acceptance & stress suite"
npm run test

Write-Host "[5/5] Production Vite web build"
npm run build

if (-not (Test-Path "dist/web/index.html")) {
    Write-Error "dist/web/index.html missing after build!"
    exit 1
}

Write-Host "ALL RELEASE VERIFICATION GATES PASSED!" -ForegroundColor Green
