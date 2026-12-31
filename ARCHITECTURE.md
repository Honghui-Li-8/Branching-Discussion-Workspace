# Trellis Architecture

Trellis is a branching AI workspace: a tree of conversations in which any span of an assistant reply can become its own child discussion, and an approved conclusion returns to the parent. This document covers how a message becomes a durable turn, how streaming survives a reconnect, and how branches keep their origin.

## Core Product Loop

1. The user signs in and opens a workspace.
2. The frontend loads a flat node list, hydrates it into a discussion tree, and opens a node-scoped conversation.
3. The user sends a message to that node.
4. The server creates or recovers an idempotent conversation turn, persists the user message, assembles context, calls the model provider, streams progress, persists the assistant message, and records turn events.
5. The user selects assistant text and branches it into a child node.
6. The server stores the branch as durable product data: child node, message annotation, and a branch event message in the child conversation timeline.
7. When the branch reaches a conclusion, the user asks for a proposal, revises it if needed, and approves it. The approved conclusion is written into the parent conversation as a merge event that names the branch it came from.

## Package Boundaries

- `client/web`: React + Vite frontend for workspace sync, discussion tree rendering, node conversation UI, OAuth entry, and SSE stream consumption.
- `server`: Express + tRPC backend for auth, ownership-scoped API handlers, turn orchestration, SSE routes, branch and merge services, database access, and postprocess jobs.
- `shared`: Shared router schemas, metadata contracts, and common types used across the frontend/backend boundary.
- `infra`: AWS CDK (TypeScript) workspace with one minimal stack that verifies the toolchain and `cdk synth`. The API is packaged by the root `Dockerfile`; see [ADR-0006](adr/0006-api-image-runs-source-with-tsx.md).

The boundary is intentionally typed. The frontend calls tRPC procedures shaped by shared schemas; the backend owns persistence and workflow correctness.

## Main Runtime Flow

```text
+----------------+   +----------------+   +----------------+   +----------------+
| React UI       |-->| tRPC API       |-->| Turn workflow  |-->| Context build  |
| - submit msg   |   | - validate     |   | - resolve turn |   | - node history |
| - idem key     |   | - ownership    |   | - persist user |   | - prompt budget|
+----------------+   +----------------+   +-------+--------+   +-------+--------+
                                                   |                    |
                                                   | writes/reads       | prompt
                                                   v                    v
                                           +----------------+   +----------------+
                                           | Postgres       |   | Model provider |
                                           | - messages     |   | - gen text     |
                                           | - turn events  |   | - return text  |
                                           | - jobs/chunks  |   +-------+--------+
                                           +----------------+           |
                                                                    events
                                                                       v
+----------------+   +----------------+                                |
| React stream   |<--| SSE route      |<-------------------------------+
| - live status  |   | - publish      |
| - replay state |   | - replay log   |
+----------------+   +----------------+
```

The most important design choice is treating a model response as a durable workflow, not a plain request/response. A browser retry, reconnect, or generation failure should not silently duplicate messages or lose streamed state.

## Turn Lifecycle

The backend turn flow is split into explicit stages:

- preflight: check credit balance, model, and node access, then resolve the idempotency key
- user persistence: write the user message before generation
- context preparation: load node data and recent conversation history
- retrieval: pull indexed context chunks when retrieval is enabled
- prompt budget: cap the conversation and retrieval sections of the prompt
- generation: call the selected model provider
- assistant persistence: write the final assistant message
- finalization: mark the turn complete and enqueue postprocess work

This keeps failure handling local to the stage where it occurred and makes the turn easier to reason about under retries.

## Streaming And Replay

The streaming layer uses SSE because the client only needs server-to-client progress for a turn. The server writes turn events durably and publishes them to a live broker. On reconnect, the SSE route replays persisted events first, then subscribes to live events, then runs a catch-up query to close the race between replay and subscription. While the stream is open it also polls the event log once a second.

The database is the source of truth and the in-process broker is the fast path. Token deltas are persisted like every other event, so a client that misses a live event still receives it from the log.

## Branch Provenance

Branching is modeled as product data, not as a UI redirect.

When a user branches from selected assistant text, the server creates or recovers:

- a child node in the same workspace tree
- a message annotation that records the source selection
- a branch event message in the child node's conversation
- an optional follow-up turn in the child conversation

The branch event message is intentionally part of the child conversation timeline. That makes the origin renderable, queryable, and explainable to the user instead of being hidden as metadata on the node record.

## Merging A Conclusion

Merging is a proposal with a lifecycle, not a copy of text. A proposal is pending until the user approves, revises, or cancels it, and a revision supersedes the previous proposal rather than overwriting it.

Approval runs in one transaction: it marks the proposal approved, marks the branch node merged with its conclusion, and writes a merge event into the parent conversation. A merged branch takes no new messages. The merge event is an ordinary message in the parent's timeline, so later turns there can use the conclusion as context.

## AI Layer

Each turn makes one streamed model call with a bounded prompt:

- Context comes from the node itself: its title, summary, status, and confidence, plus its 12 most recent messages.
- The prompt budget then limits conversation history to an estimated 3,200 tokens and retrieved context to 1,200.
- A branch starts from the text it was created from, not from the parent's full history. That keeps each discussion focused and its prompt small.
- Vector retrieval over a node's indexed messages (pgvector) is available behind `RAG_*` settings and is off by default.

The user steers the work: branching, revising, and approving are explicit actions. The model does not call tools or plan multi-step work on its own.

## Auth

Google sign-in goes through Supabase. The server verifies the Supabase token once at login, then issues its own HTTP-only session cookie. Local development has a separate sign-in path that is only available when `APP_ENV=development`, and hosted environments can restrict access with an email allowlist (`AUTH_ALLOWED_EMAILS`).

Workspaces belong to one account. Request handlers read and write through ownership-scoped queries, and `yarn check:ownership-boundary` enforces that import rule.

## Design Scope And Trade-offs

Trellis runs as one API process, one Postgres database, and an optional worker. Durable state lives in Postgres, and the process-local parts sit behind small modules.

| Area | Choice | Why | Where to change it |
|---|---|---|---|
| Sessions | In-memory store, so an API restart signs users out | No session table or extra service to run | `server/src/auth/sessionStore.ts` |
| Live events | In-process broker over a persisted event log | Low latency on one instance, with replay from Postgres | `server/src/chat/stream/broker.ts` |
| Turn execution | Runs in the API process that accepted it; a turn interrupted by a restart is not resumed, but its user message and events are kept | Streaming starts without a queue hop | `server/src/chat/runConversationTurnFlow.ts` |
| Background jobs | Postgres table with leases, retries, and backoff | Jobs need no second datastore, and several workers can share the table | `server/src/jobs/worker.ts` |
| Job types | `index` embeds messages when vector retrieval is enabled; `summary` is a registered extension point with no processing attached | Turns already enqueue both, so a handler can be added without touching the turn flow | `server/src/jobs/handlers.ts` |
| Model provider | OpenAI `gpt-*` models, plus a deterministic placeholder for tests and demos | One integration behind a small interface | `server/src/chat/providers/` |
| Context | Recent messages within a fixed budget | Predictable cost and easy to inspect | `server/src/chat/buildConversationContext.ts`, `server/src/chat/promptBudget.ts` |
| Observability | Structured logs, in-process metrics, and a `/health` endpoint | Enough to trace a turn or job without a vendor dependency | `server/src/logging/logger.ts`, `server/src/jobs/metrics.ts` |

CI runs the full test suite on every pull request to `main`. The repository also carries the configuration for a hosted review environment: Fly.io for the API and Vercel for the web client.

## Running More Than One API Instance

The product model and database schema stay the same. What changes is the state held in process memory:

1. Move sessions to a shared store such as Postgres or Redis. This comes first, because a session is only valid on the instance that created it.
2. Move rate-limit counters and the locks that prevent duplicate example workspaces to shared storage or database constraints.
3. Add shared pub/sub for turn events if latency matters. Without it, a stream opened on another instance still receives persisted events through the one-second poll.
