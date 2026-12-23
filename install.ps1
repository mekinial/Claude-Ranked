# Installs Claude Ranked on Windows, with Claude Code and Git first if they are missing:
#   irm https://raw.githubusercontent.com/mekinial/Claude-Ranked/main/install.ps1 | iex

function Install-ClaudeRanked {
  $bin = Join-Path $HOME '.local\bin'

  # Finds what was installed since this window opened.
  function Update-SessionPath {
    $saved = 'Machine', 'User' | ForEach-Object { [Environment]::GetEnvironmentVariable('Path', $_) }
    $env:Path = (@($env:Path) + $saved + $bin | Where-Object { $_ }) -join [IO.Path]::PathSeparator
  }
  function Test-Command($name) { [bool](Get-Command $name -ErrorAction SilentlyContinue) }

  Update-SessionPath

  if (-not (Test-Command git)) {
    Write-Host 'Installing Git, which Claude Code uses to download plugins...'
    if (Test-Command winget) { winget install --id Git.Git --exact --source winget | Out-Host }
    Update-SessionPath
    if (-not (Test-Command git)) {
      Write-Host 'Git is still missing. Install it from https://git-scm.com, then run this again.'
      return
    }
  }

  if (-not (Test-Command claude)) {
    Write-Host 'Installing Claude Code...'
    # In a process of its own, so that its "exit" can't close this window.
    powershell -NoProfile -ExecutionPolicy Bypass -Command 'irm https://claude.ai/install.ps1 | iex' | Out-Host
    Update-SessionPath
    if (-not (Test-Command claude)) {
      Write-Host 'Claude Code did not install. See https://code.claude.com/docs/en/setup, then run this again.'
      return
    }
    # So that "claude" also works in windows opened later.
    $user = [Environment]::GetEnvironmentVariable('Path', 'User')
    if (($user -split ';') -notcontains $bin) {
      [Environment]::SetEnvironmentVariable('Path', ((@($user, $bin) | Where-Object { $_ }) -join ';'), 'User')
    }
  }

  # Away from any project, whose own settings would load.
  Push-Location $HOME
  try {
    Write-Host 'Installing the plugin...'
    claude plugin marketplace add mekinial/Claude-Ranked | Out-Host
    if ($LASTEXITCODE -eq 0) { claude plugin install ranked@claude-ranked | Out-Host }
    if ($LASTEXITCODE -ne 0) {
      Write-Host 'The plugin did not install. Run "claude update", then run this again.'
      return
    }

    # Installing leaves a copy that is already there on its old version.
    claude plugin update ranked@claude-ranked | Out-Host

    Write-Host ''
    Write-Host 'Join the public leaderboard? It shows your nickname, totals, active days and streak.'
    Write-Host 'Token counts and estimated cost per day are sent, never prompts, code, or file or project names.'
    while ($true) {
      $name = "$(Read-Host 'Nickname (or press Enter to skip)')".Trim()
      if (-not $name) { break }
      if ($name -notmatch '^[A-Za-z0-9_-]{2,20}$') {
        Write-Host 'Use 2 to 20 letters, digits, "-" or "_".'
        continue
      }
      $answer = (claude -p "/ranked join $name" | Out-String).Trim()
      Write-Host $answer
      if ($answer -match 'on the leaderboard as') { break }
    }
  } finally {
    Pop-Location
  }

  Write-Host ''
  Write-Host 'Done. To see your stats and rank, type "claude", press Enter, then type "/ranked".'
}

Install-ClaudeRanked
