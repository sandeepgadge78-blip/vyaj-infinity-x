# VYAJ INFINITY X — Safe Branch Creation, Full Verification & GitHub Push Script
# Does NOT merge into main, deploy to Firebase, or touch production data.
$ErrorActionPreference = "Stop"

Write-Host "1. Switching to isolated feature branch feat/enterprise-business-os..." -ForegroundColor Cyan
if (-not (Test-Path ".git")) {
  git init
  git remote add origin https://github.com/sandeepgadge78-blip/vyaj-infinity-x.git
  git fetch origin main
  git checkout -b feat/enterprise-business-os origin/main
} else {
  git checkout -b feat/enterprise-business-os 2>$null
  if ($LASTEXITCODE -ne 0) {
    git checkout feat/enterprise-business-os
  }
}

Write-Host "2. Installing dependencies if needed..." -ForegroundColor Cyan
if (-not (Test-Path "node_modules")) {
  npm install
}

Write-Host "3. Running full verification (typecheck + lint + test + build)..." -ForegroundColor Cyan
npm run verify

Write-Host "4. Committing and pushing to origin/feat/enterprise-business-os..." -ForegroundColor Cyan
git add -A
git commit -m "feat(enterprise-os): full Enterprise Business OS UI, 4 themes, 16 modules & Master Dashboard"
git push -u origin feat/enterprise-business-os

Write-Host "DONE! Branch feat/enterprise-business-os is live on GitHub." -ForegroundColor Green
