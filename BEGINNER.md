# Caseleaf AI — Beginner Setup & Deployment Guide

Welcome! This guide explains in plain language how to run, connect, and deploy **Caseleaf AI** safely — without sharing secret keys in chat or committing them to Git.

---

## 1. What Is Already Working Right Now

Inside this preview workspace, Caseleaf AI runs on **one unified server** (`server.ts`, React + Vite + Express) so you can test the entire flow immediately:

- **Sign In / Register / Password Reset** with isolated accounts and hashed passwords (`scrypt`).
- **One-click fictional sample case** (*Kaveri Solar v. Vindhya Grid*) containing contradictory prices, a noisy OCR scan flag, a blank price schedule, an unsigned draft agreement, an optional AMC clause, and timestamped meeting transcript excerpts.
- **Knowledge Base** accepting PDF, scanned PDF, DOCX, TXT, Markdown, CSV/XLSX spreadsheets, images, audio/video, and pasted text.
- **Source Viewer** with PDF.js page rendering, cleaned vs. original text toggle, highlighted quotes, scanned region overlays, clickable timestamps, manual OCR correction (creates a new version and re-indexes), and expiring 5-minute private download links.
- **Verified Citation Chat** using the official `@google/genai` SDK (`gemini-helium` by default) with server-side quote verification, retry-once handling, and omission of unsupported claims.
- **Local Passage Search** offered separately if Gemini is unavailable or you prefer exact keyword excerpts.
- **Research Tools**: Agreement Review, Legal Risks, Student Explainer, Timeline, Opposing Arguments, custom templates, public website/sitemap import (blocking private network addresses), Saved Answers, and **PDF / DOCX exports** with verified references.

> **Important Note about Next.js vs. Vite Preview:**
> This AI Studio container runs on **Vite + React + Express** so it builds and previews live here without server conflicts. For a full production **Supabase + PostgreSQL/pgvector** deployment, `SETUP.sql` and the exact four environment variable names are prepared at the project root.

---

## 2. The Four Environment Variables (Exact Order)

Never paste these into chat or commit them to Git. Add them in **Vercel → Project Settings → Environment Variables** (or **Settings → Secrets** in AI Studio):

1. `NEXT_PUBLIC_SUPABASE_URL` *(public — Supabase project URL)*
2. `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` *(public — Supabase publishable/anon key)*
3. `SUPABASE_SECRET_KEY` *(server-only — never expose to browser)*
4. `GEMINI_API_KEY` *(server-only — Google AI Studio API key)*

A blank template is saved in `.env.example` at the root folder. `.gitignore` already excludes `.env`, `.env.local`, and `data/` so secrets and uploaded case files stay out of Git.

---

## 3. Set Up Supabase (Fresh Database)

1. Sign in to [supabase.com](https://supabase.com) and create a new project.
2. Open **SQL Editor → New Query**.
3. Copy the entire contents of `SETUP.sql` from this project root, paste it in, and click **Run**.
   - This creates the `vector` extension (`pgvector`), all tables, indexes, strict Row-Level Security (RLS) policies, and three **private** storage buckets:
     - `case-documents`
     - `case-exports`
     - `web-snapshots`
4. Open **Authentication → URL Configuration**:
   - Set **Site URL** to your deployed domain (for example, `https://your-app.vercel.app`).
   - Add your preview/local redirect URLs so email confirmation and password reset links return cleanly.
5. Open **Authentication → Providers → Email** and confirm email sign-in and confirmation are enabled.

---

## 4. Background Jobs & Scheduled Web Refresh

- **Document ingestion jobs**: Currently run asynchronously in bounded batches (extract → clean/classify/chunk → embed) with up to 3 automatic retries and a `Ready` status set **only after indexing succeeds**. In serverless production (Vercel), trigger a scheduled cron route every minute to pick up `queued` or `retrying` rows from `public.ingest_jobs`.
- **Website source refresh**: Public URL and sitemap imports block private network addresses (`localhost`, `127.0.0.1`, `169.254.x.x`, `10.x`, `172.16.x`, `192.168.x`) and require manual approval before entering chat search.

---

## 5. Free-Tier Quotas & Cost Tips

- **Gemini API**: Default model is `gemini-helium`. Use **Settings → Test Connection** to verify connectivity without editing code. If you see a `429` quota message, switch temporarily to Local Passage Search or upgrade your billing tier in Google AI Studio.
- **File Uploads**: Individual files are capped at 25 MB. Very long PDFs are extracted up to 60 pages per job to stay within bounded memory/time limits.

---

## 6. Troubleshooting

| Issue | What to do |
| --- | --- |
| "Gemini API is not configured on the server" | Add `GEMINI_API_KEY` in Settings → Secrets (or Vercel env vars) and restart. Local search works in the meantime. |
| "Scanned PDF shows low-text notice" | Open the file in the Source Viewer to inspect the original PDF, or reprocess once Gemini is connected. You can also edit OCR text manually to create a verified new version. |
| "Website import blocked" | Only direct public `https://` or `http://` pages are allowed. Private IPs, localhost, and redirects are blocked for safety. |
| "Permission denied / 401" | Sign in again. Session tokens are stored only in browser memory for stronger protection and clear when you refresh the tab. |

---

## 7. Pre-Launch Checklist

- [ ] Run `SETUP.sql` on a fresh Supabase project.
- [ ] Configure Supabase **Site URL** and redirect URLs for confirmation & reset emails.
- [ ] Add all 4 environment variables in exact order in Vercel (keeping the last 2 server-only).
- [ ] Confirm `.env` and `data/` are NOT committed to Git.
- [ ] Test two separate user accounts to confirm cases, documents, search, citations, and exports are completely isolated.
- [ ] Confirm **Settings → Test Connection** succeeds with Gemini before sharing with users.
- [ ] Note any manual review flags (blank pricing schedules, unsigned execution blocks, uncertain handwritten figures) in legal briefs.
