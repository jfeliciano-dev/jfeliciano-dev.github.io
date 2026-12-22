# Race to Max (OSRS)

A live race-to-max tracker for Old School RuneScape. It runs entirely in the browser on GitHub Pages and pulls data from the [Wise Old Man](https://wiseoldman.net) API. There's nothing to build and no server.

## What it shows
- **Overview card for each racer:** progress to max, total level, 99s, time to max at EHP rates, an estimated max date at the past week's pace, and XP and EHP for the last 7 days.
- **Currently working on:** the skill with the most EHP gained in the last 7 days, plus the next few. Skills already at 99 are left out.
- **Recently maxed:** 99s reached in the last 30 days are highlighted in gold on the card and in the skill grid (dates come from Wise Old Man achievements).
- **Skill buttons:** every racer's level in each skill. Click a skill to compare XP left to 99, hours left at Wise Old Man's EHP rates (including the current popular method and its XP/hr), and gains for the last day, week and year with a per-day average.

## Publish at https://jfeliciano-dev.github.io
1. On GitHub, signed in as **jfeliciano-dev**, create a new public repository named exactly `jfeliciano-dev.github.io`.
2. Upload everything in this folder (`index.html`, `racers.json`, `.nojekyll`, `README.md` and the `assets` folder) to the repo root, then commit.
3. Open **Settings → Pages**. Set **Source: Deploy from a branch** with branch **main** and folder **/ (root)**.
4. The site goes live at `https://jfeliciano-dev.github.io` within a minute or two.

If you'd rather use another repo name (for example `osrs-race`), the site goes live at `https://jfeliciano-dev.github.io/osrs-race/` instead.

## Adding racers
- **For everyone:** add the name to `racers` in `racers.json` and commit.
  ```json
  { "title": "Race to Max", "goal": "First to 99 in every skill", "racers": ["SubsideZ", "drux", "NewPerson"] }
  ```
- **Just in your browser:** use the "Add racer" box on the page. "Copy share link" gives you a URL like `?racers=SubsideZ,drux,NewPerson` that opens the page with that exact list.
- If someone isn't on Wise Old Man yet, the page shows a **Start tracking** button that adds them there.

## Notes
- **Hourly auto-update:** the GitHub Action in `.github/workflows/update-hiscores.yml` asks Wise Old Man to pull fresh hiscores for everyone in `racers.json` every hour. You can also run it by hand from the repo's **Actions** tab ("Run workflow"). GitHub pauses scheduled workflows after 60 days without any commits to the repo. If that happens, re-enable it from the Actions tab.
- An open page reloads its data once an hour. Otherwise data is cached in the browser for 10 minutes. The **Update** button on a card still triggers an update right away (Wise Old Man allows about once a minute per player).
- **Max ETA** = time to max ÷ EHP per day earned toward max over the last 12 months, using as much history as Wise Old Man has. XP earned past 99 isn't counted. Players with less than 14 days of tracking don't get an ETA yet.
- Day and year gains are only loaded after you open a skill, which keeps the page under Wise Old Man's anonymous rate limit even with several racers.
- Add `?demo=1` to the URL to preview the layout with made-up numbers.
