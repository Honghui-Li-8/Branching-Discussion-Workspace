# Trellis

Trellis (a branching discussion workspace) is a full-stack AI chat workspace for structured reasoning. Instead of forcing every subtopic into one linear chat thread, it lets you branch a focused child discussion from a specific span of assistant output and keep the branch origin attached to the data model. When the branch reaches a conclusion you approve, that conclusion returns to the parent conversation.

New here? See a [short tour of the app](TOUR.md).

# Status

Paused development since moved to work on a Claude skill & toolkit, also part of project idea here for managing agent work.

## Preview

Screenshots of the current app are in [`TOUR.md`](TOUR.md). [`ARCHITECTURE_DIAGRAM.md`](ARCHITECTURE_DIAGRAM.md) covers the runtime flow, and the seed data under [Example workspace](#example-workspace) gives you working content locally.

## Why branching?

Linear chat is weak for structured reasoning. Once a subtopic appears, you either derail the main thread or lose the idea entirely.

This app treats the discussion tree as part of the product:

- Each workspace contains a tree of decision nodes.
- Each node owns its own scoped conversation.
- A branch can originate from selected assistant text.
- The child branch keeps durable provenance back to its source.

## Core flows

1. Load a workspace, hydrate the node tree, and open a node-scoped conversation.
2. Send a message, run a backend turn pipeline, stream SSE events, and persist the final assistant reply.
3. Select assistant text, create a branch node, and bootstrap a child follow-up conversation.
4. Propose a conclusion for the branch, revise it if needed, and approve it into the parent conversation.

## Architecture at a glance

- `client/web`: React + Vite frontend for workspace sync, tree rendering, node conversations, and annotation-driven branch UX.
- `server`: Express + tRPC backend for auth, turn orchestration, SSE streaming, branch and merge services, database access, and async post-processing jobs.
- `shared`: Shared schemas, metadata contracts, and common types that keep the frontend and backend boundary aligned.

```text
+----------------+   +----------------+   +----------------+   +----------------+
| React UI       |-->| tRPC API       |-->| Turn workflow  |-->| Context build  |
| - workspace    |   | - typed input  |   | - idempotency  |   | - node history |
| - conversation |   | - ownership    |   | - persistence  |   | - prompt budget|
+----------------+   +----------------+   +-------+--------+   +-------+--------+
                                                   |                    |
                                                   | writes/reads       | prompt
                                                   v                    v
                                           +----------------+   +----------------+
                                           | Postgres       |   | Model provider |
                                           | - nodes/msg    |   | - generation   |
                                           | - turns/events |   | - final text   |
                                           +----------------+   +-------+--------+
                                                                    |
                                                                    | events
                                                                    v
+----------------+   +----------------+                              |
| React stream   |<--| SSE route      |<-----------------------------+
| - live status  |   | - live events  |
| - replay state |   | - event replay |
+----------------+   +----------------+
```

More detail:

- [`ARCHITECTURE.md`](ARCHITECTURE.md) - system design, turn lifecycle, and trade-offs.
- [`ARCHITECTURE_DIAGRAM.md`](ARCHITECTURE_DIAGRAM.md) - runtime and branch flow diagrams.
- [`adr/`](adr/README.md) - architecture decision records.

## Local setup

### Prerequisites

- Node.js 20+
- Corepack
- Yarn 4.12.0
- PostgreSQL with the [pgvector](https://github.com/pgvector/pgvector) extension available (the migrations enable it)

### Install

```bash
corepack enable
yarn install
cp server/.env.example server/.env.local
cp client/web/.env.example client/web/.env.local
```

### Configure env files

Runtime env is split by app:

- `server/.env.local` holds backend-only secrets and database settings.
- `client/web/.env.local` holds public Vite browser config.

For the easiest local setup, point both `DATABASE_URL` and `DATABASE_URL_DEV` in
`server/.env.local` at the same local Postgres database.

Make sure these values are set in `server/.env.local`:

- `DATABASE_URL`
- `DATABASE_URL_DEV`
- `APP_ENV`
- `DEV_AUTH_ENABLED`
- `DEV_AUTH_TOKEN`
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `OPENAI_API_KEY`

And in `client/web/.env.local`:

- `VITE_API_URL`
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`
- `VITE_ENABLE_LOCAL_AUTH_BYPASS`
- `VITE_DEV_AUTH_TOKEN`

Optional:

- `SERVER_LOG_LEVEL`
- `CHAT_ALLOWED_MODELS`
- `CHAT_MODEL=placeholder` and `MERGE_CONCLUSION_MODEL=placeholder` to run with deterministic replies and no OpenAI calls
- `RAG_*` settings if you want to exercise retrieval paths

### Local developer sign-in

Local development does not require completing Google OAuth. The login page can show a
"Continue as local developer" button that signs you in as a fixed, server-owned identity through
the normal session path.

It is off unless every condition below is true. The server and the browser each check their own
set, and the server never trusts the browser's answer.

Server (`server/.env.local`):

- `APP_ENV=development` — a dedicated application-environment variable, deliberately separate from `NODE_ENV`
- `DEV_AUTH_ENABLED=true`
- `DEV_AUTH_TOKEN` is set
- the request `Origin` is a loopback host

Browser (`client/web/.env.local`):

- the app is running under `vite dev`
- `VITE_ENABLE_LOCAL_AUTH_BYPASS=true`
- the page hostname is `localhost`, `127.0.0.1`, or `[::1]`
- `VITE_DEV_AUTH_TOKEN` is set, and matches the server's `DEV_AUTH_TOKEN`

The two `VITE_*` values reach the browser and are readable by anyone using the app. Treat them as
local test data, not secrets — the protection comes from the server-side environment and origin
checks, not from hiding the token.

Google sign-in stays available locally, so you can still exercise the real OAuth path.

**Upgrading an existing `.env.local`:** if yours predates local developer sign-in, it likely sets
`DEV_AUTH_TOKEN` with no `APP_ENV`. The server now **refuses to start** in that state — development
credentials outside a development environment are treated as a deployment mistake. Add
`APP_ENV=development` and `DEV_AUTH_ENABLED=true`, or remove `DEV_AUTH_TOKEN`. The variable
`AUTH_BACKDOOR_TOKEN` was retired; use `DEV_AUTH_TOKEN` instead.

### Initialize the database

Create the database(s) referenced in `server/.env.local`, then run:

```bash
yarn db:init
yarn db:seed
```

`db:init` migrates the app database target. `db:seed` seeds the dev database target, so using the same local database for both env vars is the simplest way to get a working demo dataset. `db:reset` drops and recreates the dev database target, then migrates and seeds it; seed and reset refuse any target other than `dev` (`--dev` or `DB_ENV=dev`), so the database the server reads through `DATABASE_URL` can only be reset when it is also the one named by `DATABASE_URL_DEV`.

### Run the app

Start the backend:

```bash
yarn dev:server
```

Start the frontend in a second terminal:

```bash
yarn dev
```

Optional background worker for post-processing jobs:

```bash
yarn workspace server jobs:worker
```

Open [http://localhost:5173](http://localhost:5173).

On first local sign-in, the server seeds an intro workspace for the dev user if needed.

## Useful commands

- `yarn dev` - run the web client
- `yarn dev:server` - run the backend
- `yarn test` - run unit and e2e tests, boundary checks, type checks, lint, and optional deprecation/spell checks
- `yarn test:unit`
- `yarn test:e2e`
- `yarn check:type`
- `yarn lint`
- `yarn check:ownership-boundary`

## Design scope

Trellis implements the full branching loop: authenticated workspaces, node-scoped conversations, idempotent streamed turns with event replay, branching from a selection, and merging an approved conclusion back.

It is deliberately compact in these areas:

- **Deployment:** one API process, one Postgres database, and an optional worker. Sessions are held in memory, so restarting the API signs users out.
- **Accounts:** each workspace is private to the account that created it. Sign-in is Google through Supabase, or the local developer path above.
- **Models:** OpenAI `gpt-*` models behind a small provider interface. Each new account starts with a 100,000-token credit; turns draw it down and need a positive balance.
- **Context:** each turn uses recent messages from its own node within a fixed token budget. Vector retrieval is available and off by default.
- **Control:** the user decides when to branch, revise, and approve. The model does not call tools or act on its own.

[Design Scope And Trade-offs](ARCHITECTURE.md#design-scope-and-trade-offs) covers the reasoning behind the system choices and where to change them.

## Example workspace

Every account gets an intro workspace on first sign-in. It shows the whole flow with saved conversations: branch, explore, approve, and resume in the parent.

More examples are in the app under **New workspace > Start from example**. One of them, `server/src/db/seeds/project-walkthrough.json`, is a tour of this project's architecture organized as a tree of topics.

## Engineering notes

### Server query import contract

- Request-path server modules must use scoped query exports from `server/src/db/index.ts`.
- Request-path server modules must not import unscoped resource query modules directly such as `workspace.ts`, `node.ts`, or `message.ts`.
- `server/src/db/queries/internal.ts` is restricted to explicitly allowlisted internal usage.
- Boundary enforcement check: `yarn check:ownership-boundary`

## Why this exists

I built it to work on problems that tutorial apps rarely reach: workflow orchestration, streaming, persistence, branching provenance, shared contracts, and frontend state that has to stay aligned with backend events.
