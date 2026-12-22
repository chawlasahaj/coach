# Coach Sahaj workout tracker

A phone and iPad web app for your clients: it shows the next session from your plan, a YouTube video for each exercise, and lets them log kg, reps and RIR for every set. The look follows MacroFactor Workouts.

You write plans in a Google Sheet. Everything clients log lands back in that Sheet. Running it costs nothing.

**Try it first:** open `https://<your-username>.github.io/coach/?u=demo` once it's published (step 3). Locally, run `npm run serve` and open <http://localhost:4173/?u=demo>. The demo saves only on that device.

```
  web/                 the app: static files, no build step
  apps-script/Code.gs  the Google Sheet side
  tests/               npm test, npm run e2e, npm run e2e:sheet
  PLAN.md              what's built, what's next
```

This repo is public, so no client names, plans or health notes go in it. Those live only in your Sheet.

---

## One-time setup (about 20 minutes)

### 1. Make the Sheet

1. Go to [sheets.new](https://sheets.new) and name it something like *Coach Sahaj · Training*.
2. Open **Extensions → Apps Script**. Delete the sample code, paste in everything from [`apps-script/Code.gs`](apps-script/Code.gs), and save.
3. Pick **setup** in the function dropdown at the top and press **Run**.
   - Google will ask for permission: **Review permissions** → choose your account → **Advanced** → **Go to … (unsafe)** → **Allow**.
   - "Unsafe" only means Google hasn't reviewed the script. It's your own code, running in your account.
4. Go back to the Sheet and reload it. You'll see six tabs (Clients, Exercises, Program, Log, Sessions, Settings), a **Coach** menu, and a *Test* client with a small sample plan.

### 2. Turn the script into a web address

1. In Apps Script: **Deploy → New deployment**. Click the gear and choose **Web app**.
2. Set **Execute as: Me** and **Who has access: Anyone**, then press **Deploy**.
3. Copy the **Web app URL** (it ends in `/exec`).
4. Put it in [`web/config.js`](web/config.js) as `API_URL`. (Done: this Sheet's URL is already in there.)

"Anyone" means anyone holding that URL can call the script. They still need a client's private link to read or write anything.

### 3. Host the app (GitHub Pages, free)

The repo already has a workflow (`.github/workflows/pages.yml`) that tests the app and publishes `web/` on every push to `main`.

1. In this repo on GitHub, open **Settings → Pages**. Under **Build and deployment → Source**, choose **GitHub Actions**. That's the only setting.
2. Publish: **Actions → Publish → Run workflow**. After that, every push to `main` publishes by itself in about a minute.
3. The app is at **`https://<your-username>.github.io/coach/`**, and `…/coach/?u=demo` is the demo.
4. In the Sheet's **Settings** tab, put that address in `app_url`.

GitHub says Pages isn't meant to run a business; a free tool for a few people is a grey area rather than a clear breach. To move later, Cloudflare Pages is free and allows commercial use: connect this repo with no build command and output directory `web`, then update `app_url` and resend the links. Nothing in the Sheet changes.

### 4. Add a client and send their link

1. In **Clients**, add a row:
   - `client_id`: a short id, e.g. `mom`
   - `name`: what the app greets them with
   - tick `show_rir` and `active`
   - `notes` is yours only; the app never sends it
   - `flags`: injuries to work around, e.g. `wrist, knee`. The Swap button never offers this person an exercise whose `avoid_for` matches. Flags stay in the Sheet; the app never receives them
2. Click that row, then **Coach → Make link for selected client**. Copy the link and send it on WhatsApp. Once a client has a token, their link also shows in the `link` column, so you can tap it in the Google Sheets app on your phone. That column is one formula in H2 (`=ARRAYFORMULA(IF(C2:C="","",INDEX(Settings!B:B,MATCH("app_url",Settings!A:A,0))&"?u="&C2:C))`); leave the cells under it empty.
3. Try the *Test* client's link yourself first.

### 5. Install it on their phone or iPad

- **iPhone / iPad:** open the link in **Safari** → Share button → **Add to Home Screen** → **Add**.
- **Android:** open it in **Chrome** → **⋮** → **Add to Home screen** (or **Install app**).

It then opens full screen from its own icon, keeps the screen awake during a workout, and keeps working on bad gym signal.

---

## Writing a plan (Program tab)

Use one row per exercise per session.

| Column | What to put |
|---|---|
| `client_id` | Same id as in Clients. |
| `session` | 1, 2, 3… in the order they should be done. The app always offers the lowest-numbered session not yet finished, so a missed day never skips anything. |
| `session_name` | e.g. `Week 1 · Day A` |
| `order` | Exercise order within the session. Optional; row order is used otherwise. |
| `exercise` | Pick from the dropdown. It lists the Exercises tab. |
| `sets` | Number of working sets. |
| `reps` | `8-10`, `12`, or text like `30s`. Holds and carries take a plain number of seconds or metres (`30`). The app knows them by name (plank, hold, hang, stretch, wall sit) or the `carry` pattern. On anything else, a client logging over 50 reps is asked to check the number. |
| `target_kg` | Optional. The starting load until the client has logged this exercise. After that the app sets the load from the last normal (non-deload) session: with RIR, from reps + RIR against today's target reps and RIR; without, double progression (every set at the top of the range adds a step, most sets under the bottom takes one off). A set under the range never adds weight, and a session named `Deload` gets 90% of the last normal week. Every later set starts with what the client did on the set before, so most sets are just a tick. |
| `lock_kg` | Tick it to keep `target_kg` exactly as written that day, whatever the log says. Use it for a load you've chosen on purpose, like a rehab or technique week. The client can still nudge it set to set. |
| `target_rir` | Optional, e.g. `2` or `1-2`. For a top set and back-offs, give one per set: `1, 2, 3, 3`. The set's RIR box shows it greyed out, and ticking the set logs it unless the client picked another number (a range logs its low end), so there's nothing to confirm. With no target, ticking asks. RIR is coloured by effort: 0-1 red, 2-3 yellow, 4 and 5+ green. After each set the app tells the client if they stopped short of it. |
| `rest_sec` | Rest timer after each set. Defaults to 90. `0` makes a superset with the next exercise: both show a "Superset with …" link, and the timer uses the second one's rest (so it still runs if they do straight sets). |
| `warmup_sets` | Warm-up rows added at the top. Defaults to 0. They ramp up towards the first working set (e.g. 40% × 10, 60% × 5, 80% × 3), never under the 20 kg bar on barbell lifts. |
| `note` | Shown to the client under the exercise name, e.g. "Pain-free depth only". |

To build a block quickly, copy one week's rows, paste them below, then change the session numbers and loads.

**Exercises tab:**

- `video_url`: any YouTube link, including Shorts. If it's blank, the Video button searches YouTube for the exercise. Its thumbnail is the exercise's picture; without one, the picture is a body figure with its `primary_muscles` painted in.
- `primary_muscles`: comma-separated. These drive the "Target muscles" row on Home: one chip per muscle with its sets, biggest first, scrolling sideways when there are many.
- `secondary_muscles`: shown as outlined chips.
- `bodyweight`: tick it to hide the kg box.
- `cues`: shown under **Info**.
- `pattern`: the movement (squat, lunge, hinge, glutes, h-push, v-push, h-pull, v-pull, carry, core, arms, shoulders, calves). `glutes` is for glute isolation work like abduction and kickbacks. Pick it from the dropdown.
- `equipment`: what it needs, comma-separated: dumbbells, barbell, rack, bench, cable, machine, band, kettlebell, pull-up bar, bodyweight.
- `swaps`: your preferred alternatives, comma-separated, best first. Use names exactly as they appear in this tab.
- `avoid_for`: injury flags this exercise is wrong for, e.g. `wrist` or `back, knee`. Matched against each client's `flags`. This column never leaves the Sheet; every other column in this tab is sent to the app.
- `per_side`: tick it for one-side-at-a-time exercises (single-leg, single-arm, carries with one weight). The app says "each side" and counts the time twice.
- `step_kg`: optional. The smallest jump in weight on that exercise's machine or rack, e.g. `7` for a stack that goes 14, 21, 28, or `1` for a barbell with small plates. It counts for every client who does that exercise. Left blank, the app works it out: 2.5 kg on a barbell, else the smallest jump the client has logged on that exercise. A machine or cable they've only used at one weight so far takes the smallest jump they've logged on their other machines (or cables). Otherwise dumbbells move 1 kg under 10 kg and 2 kg above, kettlebells 4 kg and everything else 2.5 kg.
- `per_hand`: tick it for exercises with a dumbbell in each hand (presses, lunges, curls, farmer's carry). The weight box then reads **kg/hand**, so nobody logs the two dumbbells added together. Leave it off for one-dumbbell exercises like the goblet squat or single-arm row.

### Swapping exercises

When a machine or bench is taken, the client taps **Swap** in the workout:

- **Choices:** your `swaps` for that exercise come first, then everything else in the library with the same `pattern`, closest muscles first.
- **Not available today:** chips like *Bench* or *Cable* hide anything that needs that equipment.
- **Injury flags:** anything flagged in `avoid_for` for that client is never offered.
- **Anything else:** the search box at the top covers the whole library, and a name that isn't in the library can be typed and used as is (it's logged under that name; add it to the Exercises tab later for a video and cues).
- **Today only:** a swap lasts for that workout; the plan in the Sheet doesn't change. Each logged set records what it replaced in the Log tab's `swapped_from` column.

To do something that isn't in the plan, the **+** at the end of the exercise strip adds any exercise from the library to that workout.

The body diagram knows these muscles: Chest, Front Delts, Side Delts, Rear Delts, Shoulders, Biceps, Triceps, Forearms, Abs, Core, Obliques, Quads, Adductors, Hamstrings, Glutes, Calves, Lats, Upper Back, Traps and Lower Back. Any other name gets a plain figure.

**When rest runs out**, the app plays a loud chime (three rising notes, twice), flashes the screen, and the timer turns into an orange count-up until the next set is ticked or the timer is tapped. Android phones also buzz. **Play the sound** in the rest timer sheet plays the chime on demand, so clients can set their volume by it. All of this needs the app open on screen: the app keeps the screen awake during a workout where the browser allows it, and a phone on silent mutes the chime. A phone that was locked shows how long ago rest ended when it's unlocked. On Android and computers clients can also turn on a notification for when they've switched apps; iPhones and iPads pause web apps in the background, so they aren't offered it.

**Estimated time** on the home screen allows about 1¾ minutes to set up each exercise, 2 minutes per warm-up, and 35 seconds of work per set (70 for `per_side`), plus the rest between sets but not after the last one. A superset's first exercise has no rest of its own, so the estimate assumes the pair is done back to back. Once a client has finished a workout in the app, the estimate is scaled to their own pace: the median of their last five workouts, timed from their ticks, with long breaks in the middle and the app left open after the last set taken out.

**When a set is hard or easy**, the next set of that exercise moves straight away. Reps under the range, or 2 or more fewer in reserve than the set's RIR target, is hard: if the same weight still makes the bottom of the range at the target RIR, the next set keeps it with fewer reps, otherwise it drops to the weight that does (at least one step, at most a fifth). Reps in the range with 2 or more to spare is easy: more reps at the same weight while that stays near the range, otherwise one step up. Without RIR, only reps count: under the range is a step down, 2 or more over the top a step up. Bodyweight and assisted work move reps only; timed and distance sets don't move. The new numbers are pre-filled (marked ↓ or ↑ in the target column, with a line saying why), so typing over them still wins. Next time's targets still come from the top-weight sets, so a dropped set doesn't hold back progression.

**New personal bests** show on the finish screen and after saving, at most one per exercise: a set heavier than any before ("25 kg × 10, up from 23 kg"), or more reps at a weight they've used before than ever at that weight or heavier ("12 reps at 25 kg, up from 10"). Bodyweight work, holds and carries without a load count the most reps, seconds or metres in one set. They're measured against every earlier working set in the Log, so the first time an exercise is done has none, and assisted work is left out.

## Seeing what they did

- **Live:** open the client's link on your own phone while they train. Home shows "Workout in progress"; tap it to watch each set as they tick it (it refreshes every 15 seconds). It's read-only, so don't press Start Workout there.
- **Log tab:** every set they tick (kg, reps, RIR), written as they go. A set they remove (swipe it left and tap Delete, or tap its number) or untick (its own box, or the top box once every set is ticked) comes off the Log too, and Undo puts it back.
- **Sessions tab:** one row per finished workout, with its duration and their notes. If a client turns on **It hurt** in an exercise's Note, its line reads `Exercise (pain)`, and that exercise's load doesn't go up next time.
- **Forgotten workouts:** when a client comes back to a workout with nothing ticked for 3 hours, the app asks whether to save it, keep going or discard it. Saving ends it at the last ticked set, so the duration stays right.
- **Email when someone finishes:** put your address in Settings → `notify_email`.
- **Progress screen (chart button on Home):** sets and kg lifted per week, which block weeks are done, and each exercise's last and best top set with an estimated 1RM trend. Warm-ups are left out unless you tap the chip.
- **Plain mode:** a switch at the bottom of Progress hides coach notes, how-to cues and effort tips on that device, for people who want names and numbers only.
- **Your own columns:** you can add columns to Log or Sessions (a `coach_comment`, say) and the app leaves them alone.

## Changing things later

- **Plan edits** show up the next time the client opens the app.
- **After editing `Code.gs`:** paste it into Apps Script, run **setup** once (it adds any new columns and dropdowns), then **Deploy → Manage deployments → ✏️ → Version: New version → Deploy**. Making a *new* deployment changes the URL; editing the existing one keeps it.
- **App changes:** merge to `main`; the workflow tests and republishes. Phones pick up the new version the first time the app is opened or brought back to the front: it reloads itself a moment later, or, mid-workout, the next time the phone is unlocked.
- **Renaming the app:** change "Coach Sahaj" in `web/config.js`, `web/index.html` and `web/manifest.webmanifest`.
- **A link leaks:** clear that client's `token` in Clients and make a new link.

Keep PAR-Q and health declarations out of this Sheet, as the PT practice memo recommends.

## Development

```bash
npm test             # logic + Code.gs against an in-memory Google Sheets fake
npm run e2e          # browser walkthrough of the demo at iPhone, iPad and small Android sizes
npm run e2e:sheet    # the app talking to Code.gs over HTTP the way Apps Script serves it, incl. offline
npm run serve        # http://localhost:4173/?u=demo
```

The e2e scripts need Playwright with Chromium. Screenshots go to `./shots`, or to `$SHOTS` if set.
