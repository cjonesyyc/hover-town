---
name: build
description: Build one milestone or task from docs/plan.md using the project agents.
argument-hint: "[milestone or task, e.g. M1 or W2]"
disable-model-invocation: true
---
Build **$ARGUMENTS** from `docs/plan.md`. If that is blank, take the first milestone with unfinished tasks.

Typing this command is the user's request to use the project agents.

1. Read `docs/plan.md`. Stop if an earlier milestone is unfinished or its user gate has not been passed; say which.
2. Do F and I tasks yourself. They touch shared files.
3. Hand each wave to its owners in one message so they run in parallel, with at most one agent per owner. Each prompt needs only the task IDs, any contract changes since the last wave, and known problems. The agents read the docs themselves, so do not paste them.
4. After each wave, make any contract changes the agents asked for, run `npm run check`, and mark tasks `[x]` only if their check passed. Fix failures by continuing the same agent, not starting a new one.
5. When the milestone's tasks are done, run `verifier` once. Send blocking defects back to the owner, then have the verifier recheck only those. After two failed rounds, stop and tell the user.
6. Correct any doc that turned out to be wrong.
7. Once the milestone passes, commit it to `main` as one commit. Do not push.
8. Report briefly: what works, what does not, how to try it, and what the user must decide. At a gate, stop and ask them to play.

A single small task does not need an agent. Do it directly.
