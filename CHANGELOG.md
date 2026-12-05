# Changelog

## 2026-12-05
- Added `scripts/memlog.sh`, `scripts/soak-scheduled.sh` and `docs/soak-2week.md` for the 2-week soak. Benchmarks and sign-off now include the 10-minute memory check and the latency-under-load observation.
- Eval scorer: `8 %` now matches `8%` (q09 failed on a correct answer in the clean-DB run, 19/20). Curly apostrophes are normalized too.
- Docs: added `docs/database.md` (it was linked from 9 places but missing), `docs/local-testing.md` and `docs/phase2-plan.md`.
- Docs: roadmap, README, sign-off, configuration, operations and architecture now match the code (Observe keys are optional, the `Dockerfile` exists, the chunking and ownership migration is committed). Phase 1 is marked as built and verified locally, with the 2-week soak still open.
- Added `.env.example` and `.gitignore`.

## 2026-12-03
- Phase 1 verification: eval 20/20, baseline 10/10, 200-request soak.
