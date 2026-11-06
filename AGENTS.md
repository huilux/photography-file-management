# Project guidance

- Start with [docs/README.md](docs/README.md) for the documentation map. Current behavior lives in the user guide and functional specification; ADRs explain decisions and identify superseded constraints.
- Before changing import, classification, reconciliation, duplicate cleanup, or recovery, read the relevant section of [docs/functional-specification.md](docs/functional-specification.md), [docs/file-operations.md](docs/file-operations.md), and the relevant [ADR](docs/adr/README.md). Preserve no-overwrite, source-read-only, confirmation, stop, rollback, and recovery boundaries.
- For UI behavior, read [docs/user-guide.md](docs/user-guide.md); use [docs/glossary.md](docs/glossary.md) for domain terms and [docs/architecture.md](docs/architecture.md) for process and trust boundaries.
- Add or update focused tests in `tests/` for behavior changes. Run `npm run typecheck` and `npm test`; use `npm run package` when changing packaging or native dependencies. Use [docs/testing.md](docs/testing.md) for behavior-to-test mapping and [CONTRIBUTING.md](CONTRIBUTING.md) for manual UI checks.
- Update the existing guide/specification when behavior changes. Add an ADR for a significant architectural decision. Keep temporary plans, task checklists, generated screenshots, and local test output outside published documentation.
