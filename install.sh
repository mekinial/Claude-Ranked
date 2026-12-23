#!/usr/bin/env bash
# Installs Claude Ranked on macOS and Linux, with Claude Code first if it is missing:
#   curl -fsSL https://raw.githubusercontent.com/mekinial/Claude-Ranked/main/install.sh | bash

# Piped into bash, this script is stdin: commands get /dev/null and questions the terminal.
main() {
  export PATH="$PATH:$HOME/.local/bin"

  # On a Mac without the developer tools, "git" is only a stub that offers them.
  if ! git --version >/dev/null 2>&1; then
    echo 'Claude Code needs Git to download plugins.'
    if [ "$(uname)" = Darwin ]; then
      echo 'Accept the window that opens (or run "xcode-select --install"), then run this again.'
    else
      echo 'Install it with your package manager, then run this again.'
    fi
    return 1
  fi

  if ! command -v claude >/dev/null; then
    echo 'Installing Claude Code...'
    curl -fsSL https://claude.ai/install.sh | bash
    if ! command -v claude >/dev/null; then
      echo 'Claude Code did not install. See https://code.claude.com/docs/en/setup, then run this again.'
      return 1
    fi
  fi

  # Away from any project, whose own settings would load.
  cd "$HOME" || return 1

  echo 'Installing the plugin...'
  if ! claude plugin marketplace add mekinial/Claude-Ranked </dev/null ||
    ! claude plugin install ranked@claude-ranked </dev/null; then
    echo 'The plugin did not install. Run "claude update", then run this again.'
    return 1
  fi
  # Installing leaves a copy that is already there on its old version.
  claude plugin update ranked@claude-ranked </dev/null

  echo
  if { exec 3</dev/tty; } 2>/dev/null; then
    echo 'Join the public leaderboard? It shows your nickname, totals, active days and streak.'
    echo 'Token counts and estimated cost per day are sent, never prompts, code, or file or project names.'
    local name answer
    while printf 'Nickname (or press Enter to skip): ' && read -r name <&3 && [ -n "$name" ]; do
      if ! [[ $name =~ ^[A-Za-z0-9_-]{2,20}$ ]]; then
        echo 'Use 2 to 20 letters, digits, "-" or "_".'
        continue
      fi
      answer=$(claude -p "/ranked join $name" </dev/null)
      echo "$answer"
      [[ $answer == *'on the leaderboard as'* ]] && break
    done
    exec 3<&-
  fi

  echo
  echo 'Done. To see your stats and rank, type "claude", press Enter, then type "/ranked".'
}

main
