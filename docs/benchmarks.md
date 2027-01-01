# Benchmarks

One backend worker, on a 2-core Linux container that it shared with the load generators. Rate limits were off, except
where noted. Treat the numbers as a floor for this setup, not as a promise for yours. Measured on 30 December 2026.

## Live editing

Every person sends edits and cursor movements over a websocket. "Reaches others" is the time until a collaborator has
the edit, "saved" the time until the sender knows it is on disk.

| Boards × people            | Edits/s | Cursors/s in | Messages/s out | Reaches others p50 / p99 | Saved p50 / p99 |
| -------------------------- | ------: | -----------: | -------------: | -----------------------: | --------------: |
| 25 × 4                     |     200 |        1,970 |          3,240 |             1.0 / 3.6 ms |      21 / 27 ms |
| 100 × 4                    |     798 |        7,817 |         12,933 |            2.4 / 13.9 ms |      24 / 61 ms |
| 1 × 100                    |     100 |          990 |         11,960 |            4.8 / 12.2 ms |      24 / 31 ms |
| 150 × 2, edits only        |   2,974 |            0 |         10,001 |             2.4 / 9.5 ms |      28 / 70 ms |

After each run, all copies of every board were identical, matched the database, and no edit was left unconfirmed.

About 20 ms of "saved" is deliberate: edits wait that long to share one disk write.

```bash
cd backend
RATE_LIMITS=0 WHITEBOARD_DB=/tmp/bench.db python cluster.py --workers 1 --port 8000
python -m benchmarks.realtime --db /tmp/bench.db --boards 100 --people 4
```

## HTTP API, with Swarm

30% "who am I", 30% list of boards, 30% activity log, 10% creating a board.

| Load                         | Completed | Errors | p50     | p95     | p99     |
| ---------------------------- | --------: | -----: | ------: | ------: | ------: |
| 1,000 requests/s             |     987/s |      0 |  1.8 ms |  5.1 ms |  8.7 ms |
| 50 users, as fast as it goes |   2,830/s |      0 | 12.5 ms | 59.2 ms | 88.5 ms |

With rate limits on, one address sending 500 requests/s got 449 answers in 10 s and 4,528 polite refusals (429), at a
p99 of 2.8 ms.

```bash
python -m benchmarks.swarm_api --rate 1000        # or --users 50, or --limited with rate limits on
```

## Inner loop

| Work                                             |     Time |
| ------------------------------------------------ | -------: |
| Move a shape: parse, check, apply, log, encode   |   7.8 µs |
| Full board of 3,000 shapes, cached               |   0.1 µs |
| The same, after an edit                          |   533 µs |
| Load that board from the database                |   2.4 ms |

```bash
python -m benchmarks.micro
```

## Failures

- Two workers behind nginx, four browsers drawing on one board, each worker killed with `kill -9` three times: all 48
  shapes arrived and the four browsers were identical at the end.
- A 23 MB board opened over a 10 Mbit/s line in 17 s, and a 2.4 MB picture was saved over 0.8 Mbit/s in 25 s.

## Not measured

- How throughput grows with more workers: two cores were not enough to tell.
- The Docker setup under heavy load. `deploy/smoke.sh` only checks that it works.
