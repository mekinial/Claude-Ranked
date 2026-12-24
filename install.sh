#!/usr/bin/env bash
# Installs Claude Ranked on macOS and Linux, with Claude Code first if it is missing:
#   curl -fsSL https://raw.githubusercontent.com/mekinial/Claude-Ranked/main/install.sh | bash

# Saves what "Turn on auto-update" under /plugin > Marketplaces saves, unless it was already chosen there.
turn_on_updates() {
  local file="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/plugins/known_marketplaces.json" new
  new=$(awk '
    { line[NR] = $0 }
    /^  "claude-ranked": \{$/ { start = NR }
    start && !end && /^  \}/ { end = NR }
    start && !end && /^    "autoUpdate":/ { chosen = 1 }
    END {
      if (!end) exit 1
      for (i = 1; i <= NR; i++) {
        print line[i]
        if (i == start && !chosen) print "    \"autoUpdate\": true,"
      }
    }' "$file" 2>/dev/null) && printf '%s\n' "$new" >"$file"
  if awk '/^  "claude-ranked": \{$/ { on = 1 } on && /"autoUpdate": true/ { found = 1 } on && /^  \}/ { on = 0 } END { exit !found }' "$file" 2>/dev/null; then
    echo 'New versions will install by themselves. To change that: /plugin > Marketplaces > claude-ranked.'
  else
    echo 'Automatic updates are off. To turn them on: /plugin > Marketplaces > claude-ranked.'
  fi
}

# Adds a "ranked" command that opens the window. It runs in a folder of its own, away from
# any project's settings, and as a one-off: that kind of run asks nothing about trust.
add_command() {
  local file="$HOME/.local/bin/ranked"
  [[ ":$1:" == *":$HOME/.local/bin:"* ]] || return 1
  if [ -e "$file" ]; then
    grep -q 'Claude Ranked' "$file" || return 1
  elif command -v ranked >/dev/null; then
    return 1
  fi
  mkdir -p "$HOME/.local/bin" && cat >"$file" <<'COMMAND' && chmod +x "$file"
#!/bin/sh
# Opens Claude Ranked in its own window. Delete this file to remove the command.
echo 'Opening Claude Ranked...'
mkdir -p "$HOME/claude-ranked" && cd "$HOME/claude-ranked" && exec claude -p "/ranked app" </dev/null
COMMAND
}

# Piped into bash, this script is stdin: commands get /dev/null and questions the terminal.
main() {
  local path="$PATH"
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
  turn_on_updates

  echo
  local name answer
  answer=$(claude -p "/ranked join" </dev/null)
  if [[ $answer == *'on the leaderboard as'* ]]; then
    echo "$answer"
  elif { exec 3</dev/tty; } 2>/dev/null; then
    echo 'Join the public leaderboard? It shows your nickname, totals, active days and streak.'
    echo 'Token counts and estimated cost per day are sent, never prompts, code, or file or project names.'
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
  if add_command "$path"; then
    echo 'Done. To see your stats and rank, type "ranked" here, or in Claude Code.'
  else
    echo 'Done. To see your stats and rank, type "ranked" in Claude Code.'
    echo 'Start Claude Code in a project folder: in your home folder it asks for trust every time.'
  fi
}

main
