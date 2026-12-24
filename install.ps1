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

  # Saves what "Turn on auto-update" under /plugin > Marketplaces saves, unless it was already chosen there.
  function Enable-Updates {
    $root = if ($env:CLAUDE_CONFIG_DIR) { $env:CLAUDE_CONFIG_DIR } else { Join-Path $HOME '.claude' }
    $file = Join-Path (Join-Path $root 'plugins') 'known_marketplaces.json'
    $isOn = $false
    try {
      $text = [IO.File]::ReadAllText($file)
      $entry = ($text | ConvertFrom-Json).'claude-ranked'
      if ($entry.PSObject.Properties['autoUpdate']) {
        $isOn = $entry.autoUpdate
      } else {
        $new = ([regex]'"claude-ranked"\s*:\s*\{').Replace($text, '"claude-ranked": { "autoUpdate": true,', 1)
        if (($new | ConvertFrom-Json).'claude-ranked'.autoUpdate) {
          [IO.File]::WriteAllText($file, $new)
          $isOn = $true
        }
      }
    } catch { }
    if ($isOn) {
      Write-Host 'New versions will install by themselves. To change that: /plugin > Marketplaces > claude-ranked.'
    } else {
      Write-Host 'Automatic updates are off. To turn them on: /plugin > Marketplaces > claude-ranked.'
    }
  }

  # Adds a "ranked" command that opens the window. It runs in a folder of its own, away from
  # any project's settings, and as a one-off: that kind of run asks nothing about trust.
  function Add-RankedCommand {
    $file = Join-Path $bin 'ranked.cmd'
    try {
      if (Test-Path $file) {
        if (-not (Select-String -Path $file -Pattern 'Claude Ranked' -Quiet)) { return $false }
      } elseif (Test-Command ranked) {
        return $false
      }
      $lines = '@echo off',
        'rem Opens Claude Ranked in its own window. Delete this file to remove the command.',
        'setlocal',
        'echo Opening Claude Ranked...',
        'if not exist "%USERPROFILE%\claude-ranked" mkdir "%USERPROFILE%\claude-ranked"',
        'cd /d "%USERPROFILE%\claude-ranked" && call claude -p "/ranked app" <nul'
      New-Item -ItemType Directory -Force $bin -ErrorAction Stop | Out-Null
      [IO.File]::WriteAllText($file, ($lines -join "`r`n") + "`r`n")
      Add-BinToPath
      return $true
    } catch { return $false }
  }
  # So that commands in it also work in windows opened later.
  function Add-BinToPath {
    $user = [Environment]::GetEnvironmentVariable('Path', 'User')
    if (($user -split ';') -notcontains $bin) {
      [Environment]::SetEnvironmentVariable('Path', ((@($user, $bin) | Where-Object { $_ }) -join ';'), 'User')
    }
  }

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
    Add-BinToPath
  }

  # Away from any project, whose own settings would load.
  Push-Location $HOME
  # Claude Code writes UTF-8, which Windows PowerShell reads as an older encoding unless told.
  $encoding = [Console]::OutputEncoding
  try {
    try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch { }
    Write-Host 'Installing the plugin...'
    claude plugin marketplace add mekinial/Claude-Ranked | Out-Host
    if ($LASTEXITCODE -eq 0) { claude plugin install ranked@claude-ranked | Out-Host }
    if ($LASTEXITCODE -ne 0) {
      Write-Host 'The plugin did not install. Run "claude update", then run this again.'
      return
    }

    # Installing leaves a copy that is already there on its old version.
    claude plugin update ranked@claude-ranked | Out-Host
    Enable-Updates

    Write-Host ''
    $answer = (claude -p '/ranked join' | Out-String).Trim()
    $isIn = $answer -match 'on the leaderboard as'
    if ($isIn) { Write-Host $answer } else {
      Write-Host 'Join the public leaderboard? It shows your nickname, totals, active days and streak.'
      Write-Host 'Token counts and estimated cost per day are sent, never prompts, code, or file or project names.'
    }
    while (-not $isIn) {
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
    try { [Console]::OutputEncoding = $encoding } catch { }
    Pop-Location
  }

  Write-Host ''
  if (Add-RankedCommand) {
    Write-Host 'Done. To see your stats and rank, type "ranked" here, or in Claude Code.'
  } else {
    Write-Host 'Done. To see your stats and rank, type "ranked" in Claude Code.'
    Write-Host 'Start Claude Code in a project folder: in your user folder it asks for trust every time.'
  }
}

Install-ClaudeRanked
