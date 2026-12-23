# Claude Ranked

A Claude Code plugin that shows how much you use Claude Code (today, this week, this month and lifetime) and, if you choose to join, how you rank against everyone else.

Unofficial: not made or endorsed by Anthropic.

## Install

Paste one line, then pick a nickname. If Claude Code is missing, this installs it too (and Git, on Windows).

**Windows** (PowerShell):

```
irm https://raw.githubusercontent.com/mekinial/Claude-Ranked/main/install.ps1 | iex
```

**macOS or Linux** (Terminal):

```
curl -fsSL https://raw.githubusercontent.com/mekinial/Claude-Ranked/main/install.sh | bash
```

Then type `ranked` in the same window, or in Claude Code.

In the terminal, `ranked` opens Claude Code with the panel showing, in a `claude-ranked` folder it makes in your home folder. Claude Code asks once whether to trust that folder. (Started in the home folder itself, it asks every time.) To remove the command, delete `ranked` (`ranked.cmd` on Windows) from `.local/bin` in your home folder.

That's all: your numbers and new versions of the plugin then update by themselves. A new version downloads in the background within about ten minutes of your first message, and is used the next time you start Claude Code.

The install line is what turns on automatic updates, which Claude Code leaves off for plugins like this one. Installed before that was added? Paste the line once more. To turn them off, type `/plugin`, then choose **Marketplaces**, **claude-ranked** and **Turn off auto-update**.

To add it by hand instead:

```
claude plugin marketplace add mekinial/Claude-Ranked
claude plugin install ranked@claude-ranked
```

Automatic updates are then off until you turn them on in that same menu. To update by hand, run `claude plugin update ranked@claude-ranked` and restart Claude Code.

The plugin uses Claude Code's hooks modules, so it needs a recent version with those turned on. It was built on 2.1.357. Claude Code warns at install that it can't check what the plugin's hooks do: they add the `/ranked` command and panel, open it when a message is just the word `ranked`, and update your numbers when a session starts and after each reply. They don't touch tool calls.

## Use

| Command | What it does |
| --- | --- |
| `/ranked`, or just `ranked` | Opens the panel: your stats and the leaderboard |
| `/ranked text` | Prints them instead |
| `/ranked currency <code>` | Shows costs in another currency, such as `SGD` |
| `/ranked join <nickname>` | Joins the leaderboard |
| `/ranked leave` | Leaves it and deletes your entry |
| `/ranked code` | Shows the private code that adds another computer |
| `/ranked link <code>` | Adds this computer to your entry |

In the panel, `d` `w` `m` `l` switch the period and `t` `c` `a` the ranking, Tab moves to the currency list, and Esc closes it.

Costs can be shown in the ten most traded currencies: USD, EUR, JPY, GBP, CNY, CHF, AUD, CAD, HKD and SGD. The leaderboard shows each player's tokens and cost, and sorts by tokens, estimated cost, or active days (ties go to the longer streak).

Once you join, your entry updates by itself: when you start a Claude Code session, and at most every 5 minutes while you work. The plugin reads log files and never calls Claude, so its updates use none of your plan.

## What the numbers mean

- **Only Claude Code on this computer** is counted. Chats on claude.ai are not in its logs.
- **Tokens** are input, output, cache reads and cache writes together, as in `/stats`. Cache reads are usually most of it.
- **Cost** is an estimate at Anthropic's API list prices, not your bill. A subscription is not charged this way. Prices are in [`prices.ts`](plugin/hooks/prices.ts).
- **Lifetime** goes back as far as your computer remembers. Claude Code deletes transcripts after 30 days by default, so on its first run the plugin also imports the older history behind `/stats`, then keeps its own record. Open `/stats` once before installing to bring that history up to date.
- **Weeks** start on Monday. Days follow your own calendar, and the leaderboard compares everyone's same calendar date.

## Privacy

- Your stats are worked out on your computer. Until you join, no usage is sent anywhere.
- Opening the panel downloads the leaderboard without sending anything about you, beyond the IP address any web request shows.
- To open on the word `ranked`, the plugin compares each message you send with that one word, on your computer. It never stores or sends your messages.
- Choosing a currency other than US dollars downloads the day's exchange rates from the European Central Bank (`www.ecb.europa.eu`), again without sending anything about you.
- Joining sends your nickname, a random computer id and, for each day, token counts and estimated cost. Your nickname, totals, active days and streak are public. Prompts, code, and file, project and model names are never sent.
- `/ranked leave` deletes all of it.

Usage is reported by each person's own computer, so the leaderboard can't prove a number is real. The database refuses impossible values, and an entry can be hidden by hand.

## The leaderboard's database

It is one Supabase project, set up by [`supabase/migrations`](supabase/migrations). Its URL and publishable key are in [`plugin/hooks/backend.ts`](plugin/hooks/backend.ts). That key is meant to be public: it can only call the leaderboard's four functions, never the tables. To run a separate leaderboard, apply the migrations to your own project and change those two values.

To hide an entry, set `is_hidden` to `true` on its row in `players`.

## Development

```
claude plugin validate plugin
claude plugin test plugin
claude --plugin-dir plugin
```

`supabase/tests/leaderboard.sql` checks the database. Run it with `psql` on a scratch Postgres that has empty `anon` and `authenticated` roles and the migration applied, never on the live project.

## License

[MIT](LICENSE)
