# ─────────────────────────────────────────────────────────────────────────
# Synchronisation automatique avec GitHub
# ─────────────────────────────────────────────────────────────────────────
# Surveille ce dossier en continu : dès qu'un fichier change (modifie par
# toi OU par Claude via le pont), attend 15 secondes d'inactivite (pour
# regrouper plusieurs changements en un seul commit), puis fait
# automatiquement git add / commit / push.
#
# Laisse simplement cette fenetre ouverte pendant que tu travailles.
# Ctrl+C (ou fermer la fenetre) arrete la surveillance.
#
# Lancement : double-clique "lancer-synchronisation-auto.bat"
# ─────────────────────────────────────────────────────────────────────────

$repoPath = $PSScriptRoot
Set-Location $repoPath

$debounceSeconds = 15
$script:lastChange = Get-Date
$script:pending = $false

Write-Host "=========================================================="
Write-Host " Synchronisation automatique GitHub"
Write-Host " Dossier : $repoPath"
Write-Host " Ctrl+C pour arreter"
Write-Host "=========================================================="

$watcher = New-Object System.IO.FileSystemWatcher
$watcher.Path = $repoPath
$watcher.IncludeSubdirectories = $true
$watcher.NotifyFilter = [System.IO.NotifyFilters]'LastWrite, FileName, DirectoryName'
$watcher.EnableRaisingEvents = $true

$action = {
    $path = $Event.SourceEventArgs.FullPath
    if ($path -notmatch '\\\.git(\\|$)' -and $path -notmatch '\\node_modules(\\|$)' -and $path -notmatch '\\\.next(\\|$)') {
        $script:lastChange = Get-Date
        $script:pending = $true
    }
}

Register-ObjectEvent -InputObject $watcher -EventName Changed -Action $action | Out-Null
Register-ObjectEvent -InputObject $watcher -EventName Created -Action $action | Out-Null
Register-ObjectEvent -InputObject $watcher -EventName Deleted -Action $action | Out-Null
Register-ObjectEvent -InputObject $watcher -EventName Renamed -Action $action | Out-Null

while ($true) {
    Start-Sleep -Seconds 2
    if ($script:pending -and ((Get-Date) - $script:lastChange).TotalSeconds -ge $debounceSeconds) {
        $script:pending = $false
        $horodatage = Get-Date -Format 'HH:mm:ss'
        $statusClean = git status --porcelain
        if ([string]::IsNullOrWhiteSpace($statusClean)) {
            Write-Host "[$horodatage] Changement detecte mais rien a committer (ex. fichier ignore)."
        } else {
            Write-Host "[$horodatage] Changements detectes -> synchronisation..."
            git add -A
            git commit -m "Sync auto $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')" | Out-Null
            git push
            Write-Host "[$horodatage] Pousse sur GitHub."
        }
    }
}
