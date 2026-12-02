# Releasing a StatWoman update

1. Change files in `app/` (the program the launchers run).
2. Bump `app/version.json` (e.g. 1.1 -> 1.2). Launchers only update when this number goes up.
3. Rebuild the installer zips in `download/` with `launchers/package.py` (it bundles `app/` into StatWoman.app and the Windows folder), so new installs start current.
4. Commit and push to `main`. Every Mac/Windows install picks it up the next time StatWoman opens.

User data (games, rosters, logos, headshots, Captivate output) lives in Documents/StatWoman and is never in this repo.
