# Contributing

## Workflow
1. Create a branch from `main`: `feat/...`, `fix/...`, `docs/...`
2. Use Conventional Commits: `feat:`, `fix:`, `docs:`, `chore:`, `refactor:`, `test:`
3. Run lint, tests, and build locally before opening a PR:
   ```bash
   yarn lint && yarn test && yarn test:e2e && yarn build
   ```
4. Open a PR using the template; keep PRs small and focused

## Standards
- TypeScript strict; avoid `any`
- ESM: relative imports end in `.js`; mocks in tests use `vi.fn()` (Vitest)
- Controllers stay thin; business logic lives in services
- New endpoints need a validated DTO (every property has a class-validator decorator, because the global pipe drops unknown properties) and tests
- Never commit `.env`, `dist/`, `baseline-results.csv`, `soak-results.csv`, `soak-summary.md` or `hnsw-results.txt` (keep them local / in `.gitignore`)

## Documentation
- Keep `README.md` and the files in `docs/` in the same PR as the change they describe: endpoints, environment variables, commands, benchmark numbers.
- Significant technical decisions get an ADR in `docs/adr/`. Copy `docs/adr/0000-template.md`, use the next number, and add it to the list in `README.md`.
- Check the relative links in the Markdown files after moving or renaming a file.

## Changes that affect answer quality
Changes to the prompt, the chat model, the embedding model, chunking settings, `RAG_MAX_DISTANCE`, or the vector index need an evaluation run (`yarn seed`, then `yarn eval` with a new `LABEL`). Record the result in `docs/benchmarks.md`. A change counts as an improvement only if the score does not get worse. See [docs/testing.md](docs/testing.md).
