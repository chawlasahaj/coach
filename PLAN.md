# Plan

**For:** Mom (on an iPad) and 1–2 PT clients.
**What they do:** open an icon on their phone or iPad, see the next session from the coach's plan, watch the YouTube demo for each exercise, and log kg, reps and RIR per set.

## Decisions

| Decision | Why |
|---|---|
| A web app saved to the home screen, not an App Store app | No store, no install friction. "Add to Home Screen" gives a full-screen app with its own icon. |
| A Google Sheet as the database, Apps Script as the API | S$0 a month, nothing to maintain, no free-tier pausing, and the coach already lives in spreadsheets. Plans are written there and logs land there. |
| GitHub Pages for hosting | Free, no new account, publishes on every push to `main` after the tests pass. Cloudflare Pages is the fallback if commercial-use terms ever matter. |
| A private link per person, no passwords | Three users. The link is remembered on the device. The data is sets and reps, never health forms. |
| Offline first | Every set is saved on the device the moment it's ticked and synced when there's signal. A workout survives closing the app. |
| Sessions in order, not by weekday | A missed day doesn't skip anything. The plan waits for the client. |
| RIR asked after each working set, in words | "How many more could you have done?" with 0 to 5+ buttons. With a target RIR the box is pre-filled and ticking logs it without asking. Coloured red (0-1), yellow (2-3), green (4+). Can be switched off per client (`show_rir`). |
| Boxes come pre-filled | Set 1 starts at a load set from last time's log (reps and RIR against the target), or the coach's target load before there's any; each later set copies the set before it. The numbers look like real values, so ticking is usually all it takes. Tapping a box selects it, so typing replaces it. |
| No client data in this repo | The repo is public. |

## Phases

- [x] **0 · Sheet backend:** tabs, a test client, data validation, the Coach menu with per-client links, optional finish emails.
- [x] **1 · The app:**
  - home: next session, target-muscle cards, exercise list, estimated time
  - workout: elapsed and rest timers, exercise strip, Video / Info / Warm Up / Note, set table with a Target ⇄ Last toggle and an RIR picker
  - finish summary, history, offline sync, demo mode
- [x] **Sheet set up and script deployed.**
- [x] **Go live:** GitHub Pages on, all clients' plans loaded.
- [x] **Exercise library and swaps:** pattern, equipment, coach's swaps and injury flags in the Exercises tab; a Swap button in the workout that filters by missing equipment and never offers a flagged movement.
- [x] **From the first sessions:** effort nudges towards the target RIR, warm-up ramps, a target RIR per set, "log the rest" at finish, supersets shown before and during the workout, a live view for the coach, adding and swapping in any exercise, kg per hand, a time estimate that counts one-side exercises and learns each client's pace, sets pre-filled from the set before, and a check on reps over 50.
- [x] **Progress and blocks:** a Progress screen (sets and kg per week, block weeks done, each exercise's last and best top set with an estimated 1RM trend, warm-ups left out unless asked), a per-device plain mode (names and numbers only), and `blockRows` + `tools/block.mjs` to write a periodised block (set ramp, RIR taper, deloads, peak weeks) into Program rows.
- [x] **Automatic progression:** the next working load comes from the log (reps + RIR against the target with RIR on; double progression without), deloads at 90% of the last normal week, the coach's `target_kg` only until there's history.
- [ ] **2 · Polish from real use:**
  - [x] new personal bests on the finish screen
  - [x] target muscles as one row of small chips, so the exercise list starts on the first screen
  - [x] weight steps that match the gym: a `step_kg` per exercise, and a machine or cable used at one weight so far takes its step from the client's other machines (or cables)
  - pull-to-refresh
  - [x] better thumbnails for exercises without a video: a figure of the muscles it works, and a short name on the workout's exercise strip
- [ ] **3 · Coach features:**
  - the flags guard from the PT memo (warn when a flagged movement's load goes up)
  - a weekly summary

## Open questions

- Mom's plan: coming from her iPad.
- Who is the second client, and do they train between sessions on their own?
- Does Mom find RIR easy, or should she get Easy / Good / Hard for the first month?
