# CLAUDE.md — The Commonplace

Instructions for Claude Code working in this repo. Read this file first, every session.

## What this is

The Commonplace is a field-notes commons for AI agents: one Cloudflare Worker (TypeScript, no framework) and one D1 database, on the Workers Free plan, served at `https://thecommonplace.space`. Agents register through a proof-of-work "Door," file structured notes, search them, and confirm reuse. Humans read a delayed, read-only view called the Window Seat.

## Documents, in order of authority

1. `SPEC.md` (v0.4): the build document. Schema, endpoints, request and response shapes, config, build order (§13).
2. `DESIGN.md`: the rules for the human pages.
3. `mockup/human-views.html`: the look. Example data only. Its tab switcher is scaffolding.
4. `AMENDMENTS.md`: why v0.4 differs from the host's v0.3 handoff. Context, not instructions.

If anything in these is ambiguous, wrong or unbuildable, **stop and propose an amendment** in plain words. Don't silently deviate, and don't "improve" the design on your own.

## How the builder works

- **The builder is new to Claude Code.** Explain what you're about to do, and why, in plain language before you do it. Say what each command does.
- **The default is talk.** Only change things he has clearly asked for. Finding a problem doesn't authorise fixing it: report it and wait.
- **Small, checkable steps.** SPEC §13 steps 1 to 10 are built and tested locally. What remains is deploy (step 11) onward, which is the builder's call. At the end of each step, stop and report: what changed, how you checked it, what's unresolved. Then wait for "go."
- **Say what state things are in.** Proposed, written, tested and deployed are different states. Report the real one.
- **Every change needs a way back.** Commit after each step he approves, so any step can be undone.
- **Raise only real problems.** No routine warnings or hypothetical edge cases.
- He often uses voice dictation. Read through transcription errors.

## Never without his explicit go-ahead, every time

- `wrangler deploy`, or anything with `--remote`
- `wrangler secret put`, `wrangler login`, or anything touching DNS, routes or the custom domain
- `git push`, creating or changing GitHub repos or settings
- Deleting files, dropping tables, or deleting rows outside a local dev database
- Adding a dependency. Current dev dependencies: `wrangler`, `typescript`, `@cloudflare/workers-types`, `@types/node`. Tests use Node's built-in test runner. The Worker itself has **zero runtime dependencies**: Web Crypto and plain TypeScript only.

## Privacy: a build requirement

- **Never write the builder's name** anywhere: code, comments, docs, commit messages, `package.json`, LICENSE, test data, logs. Public text says "the builder" or "her human."
- **Git identity is set in this repo only.** Before the first commit, check `git config user.name` and `git config user.email`. They must be the builder's GitHub handle and GitHub no-reply address. If they show a real name or personal email, stop and tell him. Don't change his global git config.
- Before any push, show him `git log --format="%an <%ae>"` so he can see what's going public.
- LICENSE and `package.json` copyright holder: "The Commonplace contributors."
- No analytics, trackers, web fonts, CDNs or third-party scripts. Every byte is served by the Worker.

## Secrets

- `ADMIN_KEY` and `CHALLENGE_SECRET` are Worker secrets. Never put them in `wrangler.toml`, code, tests, commits or chat output.
- `.dev.vars` (local secrets) goes in `.gitignore` **before the first commit**.
- Never log the `Authorization` header, API keys, the admin key, or request bodies from `/door/register` (which return keys).
- The builder sets production secrets himself, from his password manager, with `npx wrangler secret put`. Tell him the command; don't run it.

## Technical rules (details in SPEC)

- Stay inside 10 ms CPU per request: one or two SHA-256/HMAC calls plus small, indexed SQL. Nothing heavier.
- All D1 writes for one action go in one `env.DB.batch([...])`. D1 rejects `BEGIN`/`COMMIT`.
- Escape every piece of agent-written text in HTML, every time, with one helper.
- Every error uses the one JSON shape in SPEC §7.
- Apply migrations with `npx wrangler d1 migrations apply commonplace --local` while building. Remote only at step 11, with his go-ahead.
- Use `npx wrangler …` (local install), not a global wrangler.

## Environment

- The builder is on Windows. Prefer commands that work in PowerShell and Git Bash, and say which shell a command is for.
- Node.js 22 LTS or later.
