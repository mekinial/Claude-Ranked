# Claude Ranked

**See your Claude Code usage, level up, and rank against other players.**

A free Claude Code plugin that tracks your tokens, cost and streaks for today, this week, this month and lifetime, and turns them into levels, badges and a live leaderboard. Type `ranked` and it opens in its own window.

![The Claude Ranked window: your level, tokens, cost, streak and rank, with the leaderboard and badges below](docs/app.png)

*Sample data: the players and numbers are made up.*

- **Usage stats:** tokens, estimated cost, models and a year of activity, in ten currencies.
- **Levels:** climb from Bronze to Grandmaster as your lifetime tokens grow.
- **Badges:** nine to earn, mostly for streaks and good habits.
- **Leaderboard:** optional. Join with a nickname, or keep your stats to yourself.
- **Private:** the plugin never sends your prompts, code or file names anywhere, and its tracking uses none of your plan.

One line installs it on [Windows, macOS or Linux](#install). Unofficial: not made or endorsed by Anthropic.

## Install

**1. Open a terminal.** On Windows, press Start, type `PowerShell` and open **Windows PowerShell**. On a Mac, open **Terminal**.

**2. Paste one line and press Enter.** If Claude Code is missing, this installs it too (and Git, on Windows).

Windows:

```
irm https://raw.githubusercontent.com/mekinial/Claude-Ranked/main/install.ps1 | iex
```

macOS or Linux:

```
curl -fsSL https://raw.githubusercontent.com/mekinial/Claude-Ranked/main/install.sh | bash
```

**3. Pick a nickname** to join the public leaderboard, or press Enter to skip it. [What joining shares](#privacy).

**4. Type `ranked`** in the same window and press Enter. Claude Ranked opens in its own window.

That's all. Your numbers and new versions of the plugin update by themselves from then on. You can also type `ranked` inside Claude Code at any time.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| `ranked` or `claude` is not recognized, or not found | Close the terminal, open a new one and try again. If only `ranked` is missing, type `claude`, then type `ranked` in there. |
| Claude Code asks about trust every time | It does that in your home folder. Start it from any other folder. The `ranked` command doesn't ask. |
| "The plugin did not install" | Run `claude update`, then paste the install line again. |
| `/ranked` does nothing in Claude Code | Close Claude Code and open it again. The plugin needs a recent version (it was built on 2.1.357) with hooks modules turned on, which may not be so for every account yet. |
| A warning that a hook "may approve or rewrite every tool call" | Claude Code shows this because it can't check what the plugin's hooks do. They add the `/ranked` command, window and panel, open them when a message is just the word `ranked`, and update your numbers when a session starts and after each reply. They don't touch tool calls. |

Still stuck? [Open an issue](https://github.com/mekinial/Claude-Ranked/issues) and paste what you see.

## Use

| Command | What it does |
| --- | --- |
| `/ranked`, or just `ranked` | Opens the window: your stats and the leaderboard |
| `/ranked panel` | Shows them in the terminal instead |
| `/ranked text` | Prints them |
| `/ranked currency <code>` | Shows costs in another currency, such as `SGD` |
| `/ranked join <nickname>` | Joins the leaderboard |
| `/ranked leave` | Leaves it and deletes your entry |
| `/ranked code` | Shows the private code that adds another computer |
| `/ranked link <code>` | Adds this computer to your entry |

The window is a page on your own computer. On Windows it opens in Microsoft Edge, on a Mac or Linux in Chrome, and otherwise in your usual browser. It is always dark, and its colour changes with your level. The leaderboard refreshes every minute, and your own numbers change as you use Claude Code.

Where no window can open, such as over SSH or in a cloud session, `/ranked` shows the terminal panel. There, `d` `w` `m` `l` switch the period, `b` lists the badges and `t` `c` `a` the ranking, Tab moves to the currency list, and Esc closes it.

![The terminal panel, with the same figures drawn as text](docs/panel.png)

Costs can be shown in the ten most traded currencies: USD, EUR, JPY, GBP, CNY, CHF, AUD, CAD, HKD and SGD. The leaderboard shows each player's tokens and cost, and sorts by tokens, estimated cost, or active days (ties go to the longer streak).

Once you join, your entry updates by itself: when you start a Claude Code session, and at most every 5 minutes while you work. The plugin reads log files and never calls Claude, so its updates use none of your plan.

## Levels and badges

Your level comes from your lifetime tokens: Bronze, Silver (from 50M), Gold (500M), Platinum (2.5B), Diamond (10B), Master (50B) and Grandmaster (250B). Each but the last has three steps, III to I. The Lifetime leaderboard shows everyone's level.

Badges mostly reward habits rather than volume:

| Badge | Earned with |
| --- | --- |
| Full Week, Iron Month, Unstoppable | A streak of 7, 30 or 100 days |
| Regular, Veteran, Year One | 25, 100 or 365 active days |
| Explorer | 3 different models used |
| Efficient | 90% of your tokens read from cache, once past 10M |
| Billionaire | 1B lifetime tokens |

Claude Code shows a short message when you reach a new level or badge. Levels and badges are worked out on your computer from this computer's usage, and nothing more is sent for them. The levels on the leaderboard come from the token totals it already shows.

## Updates

New versions download in the background within about ten minutes of your first message, and are used the next time you start Claude Code. The install line turns this on, because Claude Code leaves it off for plugins like this one. To turn it off, type `/plugin`, then choose **Marketplaces**, **claude-ranked** and **Turn off auto-update**.

If you installed before 23 December 2026, paste the install line once more to turn it on.

## Install by hand

```
claude plugin marketplace add mekinial/Claude-Ranked
claude plugin install ranked@claude-ranked
```

This leaves out the `ranked` terminal command and automatic updates. To update, run `claude plugin update ranked@claude-ranked` and restart Claude Code.

## Uninstall

1. To delete your leaderboard entry, type `/ranked leave` in Claude Code first.
2. In a terminal, run:

   ```
   claude plugin uninstall ranked@claude-ranked
   claude plugin marketplace remove claude-ranked
   ```

3. In your home folder, delete the `claude-ranked` folder, and `ranked` (`ranked.cmd` on Windows) from `.local/bin`, and `claude-ranked-app` from `.claude`.

## What the numbers mean

- **Only Claude Code on this computer** is counted. Chats on claude.ai are not in its logs.
- **Tokens** are input, output, cache reads and cache writes together, as in `/stats`. Cache reads are usually most of it.
- **Cost** is an estimate at Anthropic's API list prices, not your bill. A subscription is not charged this way. Prices are in [`prices.ts`](plugin/hooks/prices.ts).
- **Lifetime** goes back as far as your computer remembers. Claude Code deletes transcripts after 30 days by default, so on its first run the plugin also imports the older history behind `/stats`, then keeps its own record. Open `/stats` once before installing to bring that history up to date.
- **Weeks** start on Monday. Days follow your own calendar, and the leaderboard compares everyone's same calendar date.

## Privacy

- Your stats are worked out on your computer. Until you join, no usage is sent anywhere.
- The window reads your usage from a file in your `.claude` folder, which stays on your computer.
- Opening the window or panel downloads the leaderboard without sending anything about you, beyond the IP address any web request shows.
- To open on the word `ranked`, the plugin compares each message you send with that one word, on your computer. It never stores or sends your messages.
- The window, or choosing a currency other than US dollars, downloads the day's exchange rates from the European Central Bank (`www.ecb.europa.eu`), again without sending anything about you.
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
