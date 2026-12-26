// A09 — the login-seeded intro workspace, as the client can recognise it.
//
// Every login seeds this workspace for the user (`server/src/auth/routes.ts`),
// and the server itself finds it again by title (`seedIntroWorkspace` in
// `server/src/db/queries/introWorkspace.ts`). The client uses the same rule:
// the workspace whose title equals the seed's title is the intro workspace.
// The first-run offer shows only there (owner decision, A09 R1 item 3,
// 2026-10-04).
//
// Mirrors `server/src/db/seeds/introWorkspace.json`'s `workspace.title`;
// `introWorkspace.test.ts` reads that file so the two cannot drift.
//
// Limitation: a renamed intro workspace no longer matches, so it stops showing
// the offer. Example copies never take this exact title while the intro
// exists (the server numbers them "… (2)", `nextExampleTitle`); with the intro
// deleted, a "Project Decision" copy can take it — and the server's login
// lookup then treats that copy as the intro too, so the two rules agree.

export const INTRO_WORKSPACE_TITLE = 'Project Decision: Open the Beta Before Billing?'
