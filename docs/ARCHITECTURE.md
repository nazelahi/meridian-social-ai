# Meridian Social AI — Architecture Audit & System Documentation

## Phase 1 — Initial Repository Audit Summary

- **Initial Stack Discovered**: Vite 8 + React 19 SPA (`src/App.tsx`, `src/main.tsx`), Tailwind CSS v4 (`@tailwindcss/vite`), Express 4.21 (`package.json` dependency, no `server.ts` yet), `@google/genai` (upgraded from `2.4.0` to `3.7.0`), `tsx` + TypeScript.
- **Previous Gaps**: No persistent database, no authentication/RBAC, no backend Express entry point, no Meta OAuth/Graph API client, no AI agent orchestration, no background job queue, and placeholder empty `App.tsx`.
- **Upgrades Implemented**:
  - Added full-stack Express + Vite server (`server.ts`) with security headers, rate limiting, and `tsx` runtime.
  - Built normalized 29-table relational SQLite schema (`src/server/db/database.ts`, WAL mode + foreign keys + `VACUUM INTO` backups) with strict workspace and Page isolation.
  - Note on PostgreSQL: Cloud SQL provisioning was unavailable on the active project (`NO_VALID_PROJECT`) and Firebase setup was declined, so persistence uses Node 22's native SQLite (`node:sqlite`) with normalized relational DDL that maps directly to PostgreSQL.

## Central AI Architecture (`src/server/ai/`)

- **Provider Abstraction (`geminiClient.ts`)**: Server-side `@google/genai` (`gemini-4-hydrogen` primary, `gemini-3.1-flash-lite` fallback), timeouts, exponential backoff retries, structured JSON schema validation, and token/latency telemetry in `ai_usage_records`.
- **9 Specialized Agents (`src/server/ai/agents/`)**:
  1. `researchAgent.ts` — RSS/Atom + Gemini Google Search grounding, deduplication, credibility tagging, and 7-factor `topic_scores`.
  2. `pageUnderstandingAgent.ts` — Isolated per-Page intelligence profile refinement.
  3. `contentAgent.ts` — 300–400-word Facebook copy, short caption, hashtags, CTA, image prompt, and sensitivity flags.
  4. `mediaAgent.ts` — Brand-templated SVG/backdrop thumbnail composer, user uploads, and external image provider support.
  5. `publishingAgent.ts` — Hybrid policy evaluator separating `AUTO_APPROVED` from mandatory `REVIEW`.
  6. `communityAgent.ts` — Thread-aware comment understanding, buying-intent detection, spam filter, hourly rate limits, and deterministic safety escalations (refunds, legal, medical/financial, security).
  7. `leadAgent.ts` — 9-category lead classification without fabricating contact fields.
  8. `analyticsAndStrategyAgent.ts` — Page Insights aggregation & versioned weekly strategy reports with rollback.
  9. `orchestrator.ts` — Central coordinator enforcing global/per-Page kill switches and strict Page isolation.

## Meta Official Integration & Security

- **OAuth (`src/server/meta/metaClient.ts`)**: Popup-based Meta Graph API `v21.0` OAuth (`/auth/meta/callback`) with HMAC-signed `state`, long-lived token exchange, `/me/accounts` discovery, permission diagnostics, AES-256-GCM encrypted token storage, and Graph API comment polling fallback (`syncPageCommentsFallback`).
- **Webhooks (`src/server/meta/webhookHandler.ts`)**: `GET /api/webhooks/meta` verification, `POST /api/webhooks/meta` `X-Hub-Signature-256` HMAC validation, and SHA-256 `payload_hash` 24-hour replay deduplication.
- **Sandbox Mode**: Enabled safely by default when Meta App credentials are absent or `SANDBOX_MODE="true"`, preventing accidental live Facebook publishing during testing.

## Stage 2 — Marketing Operations & Business Growth Upgrade (`src/server/ai/stage2/`, `src/server/jobs/workflowEngine.ts`)

- **Database Migration v2 (`src/server/db/database.ts`)**: Adds tables #30–#46 (`director_threads`, `director_messages`, `proactive_notifications`, `page_knowledge_items`, `content_freshness_index`, `audience_questions`, `campaigns`, `campaign_recommendations`, `competitors`, `competitor_reports`, `content_experiments`, `learning_feedback`, `recommendation_tracking`, `business_opportunities`, `automation_workflows`, `automation_runs`, `ai_budgets`) plus attribution columns on `leads`, replay hash on `webhook_events`, and regional localization on `page_intelligence_profiles`.
- **AI Marketing Director 2.0 (`marketingDirector.ts`)**: Multi-turn assistant grounded in live workspace DB snapshots returning supporting evidence, epistemic uncertainty notes, and RBAC-checked 1-click workflow execution.
- **Page Knowledge Center & Freshness (`knowledgeAndFreshness.ts`)**: Strictly Page-isolated knowledge base with bulk document chunk ingestion, expiry alerts, token/3-gram Jaccard similarity duplicate guard, and native regional localization.
- **Growth & Analytics (`campaignsCompetitorsExperiments.ts`, `proactiveAndOpportunities.ts`, `learningAndAnalytics.ts`)**: Proactive anomaly scanning drawer, recurring audience question clustering, 0–100 lead scoring + `DIRECT`/`ESTIMATED` attribution, AI campaign planning, competitor gap analysis, single-running-test-per-Page experimentation, 8-format content repurposing, strategic AI calendar generation, Root Cause Diagnostics, Recommendation Outcome tracking, and inspectable `learning_feedback` provenance.
- **Workflow Engine & Cost Governance (`workflowEngine.ts`, `geminiClient.ts`)**: Trigger -> Condition -> AI Analysis -> Approval -> Action builder with dry-run simulation, daily execution cap, max chain depth (`MAX_CHAIN_DEPTH = 3`) loop guard, and hard-cap workspace/per-Page daily AI token budgets.

