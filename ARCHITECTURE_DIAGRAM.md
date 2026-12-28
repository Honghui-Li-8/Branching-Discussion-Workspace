# Architecture Diagram

Two diagrams: how a message becomes a streamed, persisted reply, and how a selection becomes a branch. [`ARCHITECTURE.md`](ARCHITECTURE.md) explains the design behind them.

## Runtime Flow

```text
+----------------+   +----------------+   +----------------+   +----------------+
| React UI       |-->| tRPC API       |-->| Turn workflow  |-->| Context build  |
| - workspace    |   | - typed input  |   | - idempotency  |   | - node history |
| - conversation |   | - ownership    |   | - persistence  |   | - budget guard |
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

The frontend owns interaction state and the backend owns turn correctness. A message enters through tRPC and becomes a turn with an idempotency key. The turn workflow persists the user message, builds a bounded prompt, and calls the model provider.

Status changes and token deltas are written to Postgres and published to the SSE route as they arrive. After a reconnect, the route replays what the client missed from Postgres and then continues live.

## Branch Flow

```text
+----------------+      +----------------+
| User selection | ---> | Branch service |
| - source msg   |      | - idempotency  |
| - text span    |      | - ownership    |
+----------------+      +-------+--------+
                                |
              +-----------------+-----------------+
              |                 |                 |
              v                 v                 v
      +----------------+ +----------------+ +----------------+
      | Child node     | | Annotation     | | Branch event   |
      | - tree record  | | - quote/span   | | - timeline msg |
      | - focused ctx  | | - source link  | | - visible src  |
      +-------+--------+ +----------------+ +-------+--------+
              |                                   |
              +-----------------+-----------------+
                                v
                       +----------------+
                       | Child convo    |
                       | - provenance   |
                       | - follow-up    |
                       +----------------+
```

Branching is product data, not just navigation. The branch creates a child node, records the selected source span, and writes a branch event into the child conversation so the origin is visible to the user. The follow-up then runs through the same turn workflow as any other message.

When the user approves a branch's conclusion, a merge event carries it back into the parent conversation, labelled with the branch it came from.

## Where To Read The Code

| Step | File |
|---|---|
| Turn entry point and idempotent replay | `server/src/chat/runConversationTurnFlow.ts` |
| Turn stages | `server/src/chat/turnExecutionPipeline.ts` |
| SSE replay and live delivery | `server/src/chat/stream/routes.ts` |
| Branch from a selection | `server/src/annotations/branchAndSendFollowup.ts` |
| Propose, revise, and approve a conclusion | `server/src/merge/mergeNodeToParent.ts` |
