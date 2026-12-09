# StatWoman — football stats entry for Stream Deck + NewBlue Captivate

StatWoman runs on the broadcast laptop. You enter plays from a touchscreen, a tablet/phone on the same Wi-Fi, a keyboard, or the Stream Deck. Every stat updates instantly, and the files NewBlue Captivate reads are rewritten after every play. It doesn't need internet at the stadium, and there's nothing to install except Node.js.

## What's better than the old setup

| Before | StatWoman |
|---|---|
| Tap Entry (Google Apps Script) saved to the cloud and waited 1–3 s per play; it needed stadium internet | Runs locally. Each play saves in milliseconds, and the laptop is the server |
| Only "Undo last entry" | Tap **any** past play to edit or delete it. Everything after it is recalculated, because the game is stored as a play log and replayed |
| Score and situation only | Full box score: rushing, passing, receiving, defense (solo/assist, TFL, ½ sacks, INT, PBU, hurries, FF/FR), kicking, punting, returns, 3rd/4th down, red zone, drives, time of possession, scoring summary |
| Stats typed into CoachStats after the game | `coachstats_import.csv` plus an Excel macro fill your CoachStats **Play Entry** sheet for MaxPreps and postgame reports |
| Graphics data picked by hand | Stream Deck buttons choose whose line goes on air ("last ball carrier", "QB line", "top tackler", "drive summary", "next in rotation"…) |

## Installing StatWoman as an app (Mac or Windows)

- **Mac:** unzip `StatWoman-Mac.zip`, drag **StatWoman.app** to Applications and open it. If macOS blocks it the first time, go to System Settings › Privacy & Security and click **Open Anyway**.
- **Windows:** unblock the zip (right-click › Properties › Unblock), unzip it somewhere permanent, double-click **StatWoman.vbs**. It adds StatWoman to the Desktop and Start menu.
- Both need Node.js (LTS) installed once from nodejs.org. StatWoman tells you if it's missing.
- It runs in the background with no Terminal window and opens in its own window (Chrome or Edge app mode; on a Mac with only Safari use File › Add to Dock).
- Your data is in **Documents › StatWoman**, the same folder the Claude app uses.
- **Quit** (top right on the broadcast computer) stops it. Closing the window keeps it running so the iPads stay connected.

## Setup (one time, about 10 minutes)

1. Install **Node.js LTS** from https://nodejs.org (Windows or Mac).
2. Unzip this folder somewhere permanent, e.g. `Documents\StatWoman`.
3. Double-click **Start-StatWoman.bat** (Windows) or **Start-StatWoman.command** (Mac). The entry app opens in your browser at `http://localhost:8787`.
   - The black window lists a network address (e.g. `http://192.168.1.20:8787`). Open that on a tablet or phone on the same network to enter stats there.
   - Windows may ask whether to allow Node on the network. Click **Allow** (private networks) if you want tablets or a second computer to connect.
4. Click **⚙ Setup**: team names, abbreviations, colors, and rosters. You can paste rosters straight from a spreadsheet (number, name, position, one per line). Also set quarter length (12), who kicks off, and **Your team** (used for the CoachStats export).

The sample game opens with the Vestavia and Benjamin Russell rosters from your Game2 workbook. Replace them each week.

## Game night flow

- The app suggests the next play type: **Kickoff** after scores and at the half, **PAT/2-pt** after touchdowns, **Punt/FG** on 4th down.
- **Run:** tap the ball carrier, tap the yards (or type them), and optionally add tacklers. Then press **Enter Play** (or the Enter key).
- **Pass:** the passer is remembered. Choose Complete, Incomplete, Sacked, or Intercepted, then the receiver and yards.
- Down, distance, ball spot, first downs, touchdowns, safeties, turnovers on downs, and change of possession are all automatic. A preview line shows the result before you commit ("→ 1st down at the BR 34").
- **Clock** (optional): type `1119` before entering a play to stamp it. Entering the clock at each change of possession makes time of possession accurate.
- **Mistake?** Tap the play in *Recent plays*, fix it, and press **Save changes**. Or delete it.
- Keyboard: `R` run · `P` pass · `U` punt · `K` kickoff · `F` field goal · `X` PAT · `2` two-point · `N` penalty · `T` timeout · `Enter` submit · `Esc` cancel · `Ctrl+Z` undo.
- If the laptop restarts mid-game, start StatWoman again. Every play is saved to `games/current.json`.

## iPad stats entry + announcer iPads (game-night setup)

The **broadcast computer** (the one running Captivate) is the hub. It runs StatWoman and writes every Captivate file. The iPads connect to it over the press box Wi-Fi; nothing is installed on them and no Claude account is needed.

1. **Broadcast computer:** double-click `Start-StatWoman`. Make sure it's on the same Wi-Fi as the iPads (a phone hotspot works too). If the Mac asks whether Node may accept incoming connections, click **Allow** (Windows: allow it on Private networks).
2. On the broadcast computer, open `http://localhost:8787/` and press **📲 Share**. It shows two QR codes:
   - **Stats entry**: scan with the stats iPad's camera.
   - **Announcer booth**: scan with each announcer's iPad or laptop. The booth screen can't change plays.
   On an iPad held sideways the booth fits on one screen: each team's players on its own side (tap **Roster** for the whole roster), and a center panel that switches between Talking points, Drive, Team stats, Scoring, All drives and Notes. Add `?view=tablet` to the booth address to get this layout on any screen.
3. **Make them apps:** in Safari tap the Share button, then **Add to Home Screen**. You get a **StatWoman** icon (stats) and a **Booth** icon that open full screen.
4. If the Wi-Fi drops, the stats iPad shows a red bar and keeps every play you enter. They send automatically, in order, when it reconnects (nothing is entered twice).

The computer's address can change between games (new network). If the home-screen icon stops connecting, open Share again and re-scan.

## Booth screen (announcers)

Open **http://<laptop>:8787/announcer** on the announcers' own monitor, laptop or iPad. It's a separate, read-only screen that updates on every play:

- A big scoreboard with the situation and the last play
- **Offense now:** the QB, ball carriers and receivers with today's lines, bios and prep notes
- **Defense now:** the leading tacklers and big plays
- **Current drive:** plays, yards, time and every play in the drive
- **Talking points** written automatically, e.g. "VHHS has scored 16 straight points", third-down rate, red zone, longest play, drive results
- Tabs for team stats, full rosters, scoring and drives. Tap any player for their full line and bio, plus a **prep note** that's saved for the whole crew.
- **Ask the producer for a graphic:** tap **📺 Request graphic** in the situation bar to ask for any graphic: a player (best line, passing, rushing, receiving, defense, returns or kicking), a team's passing, rushing, receiving or tackles leader, the team stats or current drive lower third, any full-screen board, or your own text. You can also ask from a player's card. Requests pop up on the stats screen under *Booth requests*; tap **Load** to put one on air, or use the Stream Deck `/sd/request` button. Add `?name=Color` to the booth address so the stats desk sees who asked; you can withdraw your own requests until they're loaded.
- **Booth notes** (storylines, pronunciations) are shared by everyone.

Add year, height, weight and a note to each roster line in Setup (`11, Charlie Taaffe, QB, Sr., 6-1, 190, Committed to UAB`) and they show up on the booth screen and the graphics.

## Broadcast graphics

Your Captivate templates keep working from the CSV files. The files now also carry `photo`, `logo`, `bio`, `year` and `ht_wt` columns for image and text fields.

StatWoman also has its own animated graphics at **http://<laptop>:8787/gfx**. It's a transparent 1920×1080 page with:

- A **scorebug** with logos, timeout pips, a possession arrow, down & distance, a FLAG takeover, a RED ZONE tag, and a score flash
- A **player lower third** with headshot (or big jersey number), bio, four stat boxes and a team-color stat line. The numbers update live while it's on air.
- **Full-screen boards:** team stats, game leaders, scoring summary, drive and matchup
- An automatic **TOUCHDOWN / FIELD GOAL / SAFETY banner** in the scoring team's colors

Use it anywhere that can show a web page: a browser input in Captivate (if your edition has one), or vMix, OBS, Wirecast or TriCaster. You can split it into separate sources with `?only=scorebug`, `?only=lower`, `?only=board` or `?only=banner`. The /deck page lists every option, including a green background for chroma key.

**Look:** the graphics share Courtside Stat Desk's look: a dark band with each team's color fading in from its edge, logos on the color, heavy upright lettering, and light pills and tabs. The scorebug has a down & distance tab on top (red in the red zone, yellow for a flag), name over logo for each team, big scores with timeout dashes, the quarter and clock in the middle with the ball spot, and a strip underneath for the game title (Setup › **Game title under the scorebug**; leave it blank to hide the strip). Player lower thirds show a cut-out headshot rising above the band with a faint jersey number behind the name. While a lower third is up, the scorebug stacks in the top right corner and the lower third takes its spot (Setup › **Lower thirds** can switch this off). In Setup, each team has a **Scorebug name** (e.g. VESTAVIA, BEN.RUSS.) and a main color.

**Logos and headshots:** put `VHHS.png` and `BR.png` in `assets/logos`, and headshots in `assets/headshots/VHHS/11.png` (folder = team abbreviation, file = jersey number). New files appear within 15 seconds. The official Vestavia Hills **VH Block Mark** (from the VHCS Brand and Identity Guide) is already included as `assets/logos/VHHS.png`, and Vestavia's colors are set to the guide's PMS 288 blue `#23356F`, PMS 200 red `#C32032` and PMS 124 gold `#EAAA00`. Replace any logo by dropping in a new file with the same name.

## Players who share a number

List both on the roster with the number repeated (`2, Noah Boylan, RB` and `2, Jaylen Smith, CB`). StatWoman keeps them separate everywhere: stats, booth cards, lower thirds and the Captivate player files (which add a `player_id` column such as `2~CB`). When you type 2, the position decides: a ball carrier gets the RB, a tackler gets the CB. If both fit, a "Which #2?" bar asks you to tap the name. Headshots for shared numbers: `2-CB.png`, or name the file after the player's last name (`smith.png`). Stream Deck: `/sd/feature/player?team=home&num=2&pos=CB`. CoachStats only knows numbers, so its export combines the two.

## Stream Deck

Open **http://localhost:8787/deck**. It lists every button address with a Copy button.

- Use the built-in **Website** action with *Access in background* (or "GET request in background") ticked. You can also use the free **API Ninja** plugin with a GET request.
- **Graphic + animate in one press:** make a **Multi Action** with (1) a StatWoman address such as `/sd/feature/qb?team=offense`, (2) a 0.3 s delay, and (3) whatever button you already use to take the Captivate lower third to air. Because the address fills `featured.csv` first, the graphic animates in with the right player.
- Full-screen boards: `/sd/board/team`, `/sd/board/leaders`, `/sd/board/scoring`, `/sd/board/drive`, `/sd/board/off`. Lower third: `/sd/lower/out`, `/sd/lower/in`.
- Useful game buttons: `/sd/flag` (FLAG on the scorebug), `/sd/timeout?team=home`, `/sd/undo`, `/sd/endq`, `/sd/status` (score text on a key).

## NewBlue Captivate

In Captivate, add the files in the **output** folder as spreadsheet (CSV) data sources and bind columns to your templates. The /deck page lists every column.

- **Scorebug** → `scorebug.csv` (scores, quarter, clock, down & distance, ball on, possession dot, timeouts, FLAG, RED ZONE)
- **Player lower third** → `featured.csv` (title, headline, stat line, four big-number boxes, team color)
- **Team comparison** → `team_stats.csv` (stat, home, away rows) or `team_stats_wide.csv`
- **Leaders / tables** → `leaders.csv`, `home_players.csv`, `away_players.csv`
- **Drive / scoring / ticker** → `drive.csv`, `scoring.csv`, `last_play.txt`
- Everything in one file → `game.json` (Captivate Broadcast JSON reader)

The same files are also served at `http://<laptop>:8787/data/<file>`.

To write the files somewhere else (e.g. a shared folder on the graphics PC), change `outputDir` in `settings.json` to a full path, such as `"\\\\GFX-PC\\StatWoman"`. You can also set the `OUTPUT_DIR` environment variable.

## Shared games folder (every computer sees every game)

Each computer keeps its finished games in **Documents › StatWoman › games**. To share them, open **Setup › Shared games folder** on each StatWoman computer and point it at the same synced folder: Google Drive, OneDrive, iCloud Drive or Dropbox, with that app installed and signed in to the same account. StatWoman lists the ones it finds on the computer; tap one (it adds a *StatWoman games* folder inside) and press **Use this folder**, or type a full folder path.

- **Start new game** then saves the finished game to the shared folder, and every computer sees it in **Past games**, season stats and last-game graphics.
- The game in progress always stays on the computer running it, so two computers open at once never overwrite each other.
- **Copy them to the shared folder** moves a computer's earlier games over (once per computer). Season ticks (Past games checkboxes) are shared too.
- If the cloud folder isn't there (its app closed, no sign-in), StatWoman says so and saves to the computer until it's back.
- Use a folder just for StatWoman. Courtside Stat Desk games in the same folder are ignored, but keep them apart anyway.

## Season and last-game graphics

Every game archived with **Start new game** feeds season stats. A season is a school year (August through July), and only games played **before tonight** count, so the numbers don't move during the game. In **Setup › Past games**, untick a game (a scrimmage, say) to leave it out. Players are matched by jersey number and name (or number alone when a name is missing); teams by abbreviation, so keep each team's abbreviation the same all season.

- **Player graphics: Tonight / Season / Last game** in the lower-third panel sets what a tap on a player row (or *Last play's player*) shows. The category (rushing, passing, receiving, defense…) is picked from the player's season or last-game stats. *Season*: totals plus yards or tackles per game. *Last game*: their line from the team's previous game, the opponent and the result. These go to Captivate through the same featured fields.
- **Team season** lower third: record, points for and against, yards per game (rush and pass).
- **Season: away / home** boards: season leaders in passing, rushing and receiving yards and tackles, next to the record and team averages.
- The booth's player card shows the season and last-game lines, and the booth can request all of these. Stream Deck: `feature/player?…&scope=season` or `&scope=last`, `feature/teamseason?team=home`, `board/season-home`.
- Season numbers only cover games you tracked, so an opponent's numbers only include games against teams you've broadcast.

## Fan link (live stats for fans, from anywhere)

**Share › Turn on fan link** gives you a public web address (https://….trycloudflare.com) with a QR code. Fans and parents open it on their phones, in the stands or at home, with no Wi-Fi password: the score, quarter, down and distance, scoring summary, player stats, team stats and play-by-play, updating every few seconds.

- Fans see only that page. No booth notes, player notes, booth requests, Setup, Stream Deck or Captivate files, and nothing can be changed from it.
- The StatWoman computer needs internet. The first time, StatWoman downloads Cloudflare's free `cloudflared` program (no account needed).
- **The address changes each time you turn the fan link on**, so share the new QR code or link each game. It stays on (and comes back when StatWoman reopens) until you press **Turn off**. While it's on, StatWoman checks it every 20 seconds and starts a fresh link by itself if it stops working.
- On the same Wi-Fi, the same page is also at `http://<this-computer>:8787/fans`.
- **Permanent address (one link all season):** with your own domain in a free Cloudflare account, create a tunnel (Networking › Tunnels › Create Tunnel), add a route › *Published application* with your address (e.g. `football.yourschool.com`) and Service **HTTP** `127.0.0.1:8797`, then paste the tunnel's token and the address into **Share › Fan link › Permanent address**. If Courtside runs on a different computer, give each computer its own tunnel; on the same computer, one tunnel can carry both routes (basketball `127.0.0.1:8789`, football `127.0.0.1:8797`).
- **After the game:** the fan link keeps the final box score up for 24 hours after the final, then shows *No game right now* until the next game starts. With the permanent address on 1rebelathleticsstats.com, the website keeps a saved copy for those 24 hours even if this computer is shut off.
- **One link for every game:** the games home page in the Courtside Stat Desk repository (`hub/`) lists every game you stream, basketball and football, with live scores, and fans tap the one they want. It reads each fan link's `/summary.json`.

## Printable box score and past games

**Setup › 🖨 Print box score** opens a box score for coaches: logos, score by quarter, scoring summary, team stats and both teams' passing, rushing, receiving, defense, kicking, punting and returns. Print it, or choose *Save as PDF* as the printer. It works mid-game too.

**Setup › Past games** lists every game archived by **Start new game**, newest first, with the score. **🖨 View / print** opens that game's box score, **CoachStats CSV** downloads its CoachStats file, and **⬇** downloads the game file. None of these change the game you're on.

**Undo** removes exactly the play it shows, even if another device entered a play between the two taps.

## After the game: CoachStats / MaxPreps

1. In StatWoman: **Setup → CoachStats CSV** (or use `output/coachstats_import.csv`).
2. Open your game workbook (e.g. `Game2.xlsm`) and **save a copy first**.
3. Press `Alt+F11`, then **File → Import File…**, and pick `excel/StatWomanImport.bas`.
4. Press `Alt+F8` and run **ImportStatWomanPlays**. Then pick the CSV.
5. The macro writes only the hand-entered Play Entry columns: E time, M/N spot, O action code, P/Q players, W/X tacklers, Z/AA sackers, AB hurry, AC PBU, AD/AE/AH/AI kicks, AL–AS turnovers, AW blocks, and AX penalty text. Formula columns are never touched.
6. Check the **Error Check** tab, then run your normal MaxPreps export and reports.

Notes: each `*` row flips possession in CoachStats, so the first possession is set from **Your team** in Setup. Quarter breaks are written as `0` in column E on the last play of the quarter, and the final play gets `F`. Timeouts are not exported, so enter them on the CoachStats Time Outs form if you track them there.

## Rules used

NFHS defaults: kickoffs from the 40, touchbacks to the 20, a free kick from the 20 after a safety, and sacks counted as rushing (switch to passing in Setup). Penalties use half-the-distance automatically. Toggle **Automatic 1st down** or **Loss of down** as called. For overtime (Kansas plan), use **Spot ball** to place the ball at the 10.

## Files

```
server.js            local server, Stream Deck endpoints, NewBlue output writer
engine.js            football rules + stats (replays the play log)
public/index.html    entry app            public/announcer.html  booth screen
public/gfx.html      broadcast graphics   public/deck.html       Stream Deck & NewBlue reference
assets/              logos/ and headshots/ (your images)
excel/StatWomanImport.bas   CoachStats importer macro
output/              files for Captivate (created on first run)
games/               current.json + archived games
```


**Touchdown button and automatic yards:** on runs, completions and every return there's a gold **🏈 TOUCHDOWN** button that fills in the exact yards to the end zone. On runs and passes you can also pick where the ball ended (for example BR side, 12) and press **Calculate yards**; StatWoman works out the gain or loss from the line of scrimmage.
