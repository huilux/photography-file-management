# Project guidance

- Start with [docs/README.md](docs/README.md) to distinguish current specifications from historical plans. Treat `docs/archive/` as archived design evidence, not an active task list.
- For changes to import, classification, reconciliation, duplicate cleanup, or recovery, read the relevant section of [docs/v1-functional-specification.md](docs/v1-functional-specification.md) and its [ADR](docs/adr/) before editing. Preserve the documented no-overwrite, source-read-only, and recovery boundaries.
- For UI behavior, use [docs/gui-information-architecture.md](docs/gui-information-architecture.md); use [CONTEXT.md](CONTEXT.md) for domain terms. The visual redesign proposal is not the current UI specification.
- Add or update focused tests in `tests/` for behavior changes. Run `npm run typecheck` and `npm test`; use `npm run package` when changing packaging or native dependencies.
- For a new feature, keep the feature specification, implementation plan, tasks, and corresponding tests linked as described in [docs/README.md](docs/README.md).
