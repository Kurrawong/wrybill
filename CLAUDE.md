# CLAUDE.md

Read [HANDOVER.md](HANDOVER.md) before you start work. It gives the purpose of wrybill, the repo layout, how to run it, and the open work.

## Git rules

These rules hold until David says otherwise. David is the only contributor. Several of his other repos use wrybill and send changes back to it, through sessions that also follow these rules.

1. Before any work, run `git pull --rebase origin main`. Other sessions, cloud or local, may have pushed to `main`.
2. Commit directly to `main`.
3. Push each commit to `origin main` as soon as it is done: `git push origin main`.
4. Do not create branches.
5. Do not open pull requests.
6. If a push is rejected, run `git pull --rebase origin main`, fix any conflicts, and push again. Do not force-push `main`.

Commit messages use the form `type(scope): what changed`, for example `fix(app): ...` or `feat(lucene): ...`. Look at `git log` for the style.

## Writing style

David prefers plain, factual text: short sentences, the fact first, no hype words, no em dashes. This applies to docs, commit messages and replies.
