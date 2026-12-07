<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

- All data (roster, registered students, exams, attempts, alerts, results, staff passwords, class tests, bot) lives in `public` tables with every PUBLIC/anon/authenticated privilege revoked; only server functions using the admin client reach them, because there is no user auth.
- Staff access is checked server-side per call: `IT_ADMIN_PASSCODE`, and `staff_credentials` rows override `DIRECTOR_PASSCODE`/`TEACHER_PASSCODE` (`teacher:<id>` per teacher). Verified PINs stay in component memory only.
- Students sign in with ID + result passcode (SHA-256 `hashResultPin`, caller-scoped `bh_pin_guard` lockout); room codes are checked server-side only before creating a new Director exam or class-test attempt, so login and saved-attempt recovery remain independent of room entry. Only IT Admin can read or generate room codes.
- Registration matches `school_roster` canonical names (one per roster ID), needs the IT Admin `registration_code`, a JPEG and face-check quotas in `exam_events`; photos sit in the private `student-photos` bucket.
- Screens poll server state every few seconds; exam attempts keep personal deadlines (offline never pauses them); time, pause, award, reset and submission changes go through service-role-only RPCs so they are atomic.
- Cohort size (`exam_settings.expected_concurrency`, NULL=All) drives `syncPlan`: 60+ uses 25 s heartbeats with per-tick jitter; heartbeats yield to in-flight saves so submissions go first.
- Removal archives instead of deleting marks (rounds, alerts, banks); IT Admin "Delete" is the only hard delete. Batch labels use `academicYear()`.
- Class tests: entry window enforced by a DB trigger; `selected_codes` (NULL = whole sections) limits makeup tests; `bonus_questions` count as correct in `quizScore`; retake deletes one attempt and grants entry permission; extensions use `quiz_extend_time`.
- Teacher marks table receives Director exam papers, class quizzes and hand-recorded tests but defaults to the Director category; use the same browser-side category filter for columns, totals and Excel selection so unrelated tests do not affect official averages. Excel files use the teacher's own returned data, never a public download endpoint.
- Emergency web exam access retains the staff unlock and adds student-specific hashed one-use permission codes issued by IT Admin, redeemed with a verified student session and atomic consume, with expiry and failed-guess throttling; all exam protections remain on.
- Class-test help and reports live in private `quiz_requests`, read and dismissed only by the owning teacher, keeping them separate from Director alerts; inbox removal is archival, including bot help messages.
- Teacher class tests use a selected-test view and an Add Test dialog, preserving copied papers and independent saved marks when switching tests.
- Vercel only proxies to the Lovable-published site (`vercel.json`); Cloud server keys can't leave Lovable.
- The shared student Exam screen owns the `exam-active` body class only while a loaded paper is unfinished, with effect cleanup; global CSS hides the deployment badge in that state to prevent accidental departures without changing visibility elsewhere.
- Unlimited offline exam mode: network loss never pauses or blocks an attempt; answers and departure counts persist locally. Official completion seals an immutable app-level queue with a server-issued per-attempt receipt and retries until acknowledged; the private RPC validates the current session, grades atomically, deduplicates delivery and never replaces blocked/reset/released results. Local storage is not tamper-proof or a trusted clock.
- Cached profiles require the same saved session and device binding; they never authorize new exam entry, results or review downloads offline. The student portal owns its offline notices so the global offline dialog cannot cover its completion screen.
- Published offline shell caching uses generateSW with one preview/iframe/kill-switch guarded registrar; only student navigation and hashed static assets are cached, never server functions, results or private photos, so cold offline recovery cannot leak release-only data.
- Master traffic gate `exam_settings.traffic_paused`: sync/open responses carry `trafficPaused`; devices then skip answer syncs and probe about once a minute, flushing on reopen — so IT Admin can shed load without kicking anyone out.
- One device = one student: the browser stores `bh_bound_student_id`; `loginStudent` refuses another ID unless that owner's `device_binding_reset_at` (IT Admin "Clear Device Binding") is newer than the binding — so shared phones are blocked server-side.
- Teacher marks round filter (`marksColumnsForRound`) keeps only the chosen round's Director exam columns for table, totals and Excel alike.
- Exam PDFs for staff come from `staffPaperPdf` (Director: any bank; teacher: own banks) rendered by `PaperPdfButton` through `downloadPaperPdf`, with no answers.
- Student-portal "liquid glass" styling is scoped to `body.student-portal .glass/.tile` and header utilities; the A/B/C/D choice buttons must never be restyled. No AI explanations or curriculum-unit tagging may be added to questions.
- Data restored from the old project's CSV exports and photo zips; never drop, truncate or overwrite live tables or `student-photos` objects.
