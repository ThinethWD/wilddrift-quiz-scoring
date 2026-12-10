# WildDrift Quiz Scoring

First version of the organiser portal for Kahoot Excel scoring. Supports configurable rounds and questions, company/team registration, participant names, device nickname matching, overlapping-answer decisions, score overrides, bonuses, penalties, undo, Excel export, print, and a separately published projector page.

## Install in your existing Supabase project

The five foundation tables have already been created in your project.

1. Open `supabase/02_portal_functions.sql` as text.
2. Copy its full contents into a new Supabase SQL Editor query and run it.
3. Check for a success message.

For an entirely fresh Supabase project, run `supabase/01_foundation.sql` first, then `02_portal_functions.sql`. The foundation script creates tables and is intended to run once. The second script adds version checks, audit history and restricted database functions. It can be run again.

## Add the files to GitHub

1. Extract the ZIP on your computer.
2. Open https://github.com/ThinethWD/wilddrift-quiz-scoring.
3. Choose Add file, then Upload files.
4. Open the extracted project folder. Upload its contents so `package.json`, `package-lock.json`, `index.html`, `vercel.json`, `src`, `supabase`, and `tests` appear at the repository root. Preserve the folders.
5. Commit the upload to the main branch. The included README replaces the starter README.

## Deploy with Vercel

1. Sign in to Vercel and choose Add New, then Project.
2. Import `ThinethWD/wilddrift-quiz-scoring` from GitHub. Grant Vercel access to the repository if requested.
3. Choose Vite as the framework. Keep Root Directory at the repository root, Build Command as `npm run build`, and Output Directory as `dist`.
4. Deploy. Open the resulting address and sign in with the organiser email/password created in Supabase Authentication.

The supplied Supabase project URL and publishable key are configured in `src/app.js`. They are public application configuration. To point to another project, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in Vercel and redeploy. Keep administrator secrets and passwords private.

## Run a quiz

1. Create an event. Defaults are five rounds and eight scored questions per round.
2. Register the teams. Team names are the expected Kahoot nicknames. Participant names and confirmed aliases are optional.
3. Upload each full `.xlsx` Kahoot report in its corresponding round.
4. Confirm the import review. Exact registered names and confirmed aliases are matched automatically. Select a team for each unfamiliar nickname. For a reconnect, assign both nicknames to the same registered team. An overlapping submitted answer requires your choice. Missing device entries contribute zero and can be superseded by the actual submitted response from a replacement device.
5. Confirm any absent team explicitly. Save the round after all names and overlapping answers are resolved.
6. Use Score desk to select and replace an individual score, cancel a question by setting it to zero, award a fixed score to all teams, or apply a bonus or penalty. Every adjustment requires a reason and a confirmation preview.
7. Open Leaderboard to inspect totals. Publish leaderboard updates the projector view. Open projector provides a separate read-only link. That link refreshes every five seconds and shows the latest published snapshot.
8. Export Excel or print from the leaderboard. Compact projector text is designed for larger team lists, and large text is available in its controls.

## Scoring rules

Cumulative total equals the sum of adjusted round totals plus event bonuses and penalties. Each round is the sum of selected question scores plus round bonuses and penalties.

A question override replaces the question's score. The latest active applicable override wins, including a later all-team override after an individual override. Undo restores the effect of earlier active adjustments. A bonus/penalty is added once. A round-specific bonus or penalty is included in its round column. Event adjustments have their own column.

Identical totals share competition ranks such as 1, 1, 3. Teams within a tie are listed alphabetically for display. Future rounds appear as dashes. Full Kahoot exports are required and question totals must reconcile with Final Scores. Question numbers come from scored-question order, which may differ from slide numbers.

Replacing a round requires confirmation and retains applicable scoring adjustments. The previous report is retained in `quiz_audit`. Adding a team after an import marks existing rounds for review. Confirm that new team's participation or absence before publishing again.

## Development and verification

Use Node.js 22 or newer.

```sh
npm ci
npm test
npm run build
npm run dev
```

The automated tests cover original two-round totals, full-point replacement, cancellation, undo, adjustment precedence, bonuses/penalties, reconnect merging, unresolved names, missing teams, overlapping responses, ties, Excel import reconciliation and Excel export.

The sample fixtures are taken from the supplied practice exports. They are test data only. The application starts with the events and scores stored in your Supabase account.

Database setup and access control have also been exercised against a local PostgreSQL-compatible engine. An event version is checked under a row lock for every scoring mutation, preventing stale tabs from overwriting newer data. Original reports and changes are preserved. Published display results are restricted to the event name, team names, ranks and score fields.

A browser rehearsal using simulated sign-in and a local PostgreSQL-compatible database passed event creation, team registration, real report uploads, the Q6 correction, cumulative results, Excel download and projector publication. Live authentication, data persistence and projector access against your deployed Supabase project must be checked after deployment. A short rehearsal with the practice reports should precede competitive use.
