# Open-source readiness: progress

Counts only. This file never names a denylisted term; run the scanner locally with the private denylist to see them.

## Denylist

- 2026-12-08: draft denylist written outside the repo (`../zap-grant-denylist.txt`, 26 patterns) for maintainer
  review. Not yet reviewed.

## Scan results

| Date | Scan | Scope | Result |
| --- | --- | --- | --- |
| 2026-12-08 | `scan tree` (task 1.3, first run) | tracked files at `50a6815` + task 1 | 750 hits in 75 files |
| 2026-12-08 | `scan tree` after task 2 | `src/` | 0 hits under `src/` |
| 2026-12-08 | `scan tree` after task 3 | `test/` | 0 hits under `test/`; 1061 tests before and after, both configurations green |
