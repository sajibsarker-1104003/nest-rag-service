# Two-week soak (Phase 1 assessment)

Roadmap criterion: the module runs for 2 weeks in a test environment without memory leaks, with P95 latency and per-query cost documented.

## Setup
1. Run the API as a production-style process, without `--watch` (watch mode adds rebuild noise):
   ```bash
   yarn build && yarn start
   ```
   Keep it running for the 2 weeks (a `systemd` user service or `pm2` helps if the machine reboots).
2. Log memory every 5 minutes:
   ```bash
   INTERVAL=300 nohup ./scripts/memlog.sh > /dev/null 2>&1 &
   ```
   Output: `memlog.csv` (`date,time,pid,rss_mb`). A changed `pid` means the API restarted; start counting again from there.
3. Run one soak round every 6 hours with cron (`crontab -e`):
   ```cron
   0 */6 * * * cd /path/to/nest-rag-service && EMAIL=a@b.com PASSWORD=password123 IN_PRICE_PER_M=0.15 OUT_PRICE_PER_M=0.60 REQUESTS=100 ./scripts/soak-scheduled.sh
   ```
   Output: `soak-history/<date>.log`, `soak-history/<date>-summary.md`, and one line per run in `soak-history/index.txt`. Use a test user and the seeded eval documents. The machine and the embedding server must stay on.

## After 14 days
- RSS trend: plot or scan `memlog.csv`. No leak if RSS levels off (small ups and downs) and does not climb steadily over days.
- P95 and cost per round: `soak-history/index.txt`.
- Failures: any round with `fail` above 0, and the cause from the log.
- Record the result in [phase1-signoff](phase1-signoff.md) and [benchmarks](benchmarks.md).

## Pass criteria
- Failure rate under 1% (excluding provider outages, which you list separately).
- P95 stays in the same order of magnitude as the baseline (see the note on latency under sustained load in [benchmarks](benchmarks.md#latency-under-sustained-load)).
- RSS does not rise steadily over the 14 days.
