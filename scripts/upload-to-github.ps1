param(
    [Parameter(Mandatory=$true)]
    [string]$RepoUrl,
    [string]$Branch = "main",
    [string]$CommitMessage = "Initial commit: VYAJ INFINITY X Phase 1"
)

$ErrorActionPreference = "Stop"

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Error "Git installed nahi. Aadhi https://git-scm.com/download/win varun Git install kara."
    exit 1
}

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not (Test-Path ".git")) {
    git init
    git branch -M $Branch
}

git add -A
$status = git status --porcelain
if ($status) {
    git commit -m $CommitMessage
} else {
    Write-Host "Navin badal nahit (working tree clean)."
}

$remotes = git remote
if ($remotes -contains "origin") {
    git remote set-url origin $RepoUrl
} else {
    git remote add origin $RepoUrl
}

Write-Host "Pushing to $RepoUrl ($Branch)..."
git push -u origin $Branch
Write-Host "Upload complete!"
