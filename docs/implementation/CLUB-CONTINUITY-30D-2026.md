# Bounded 30-calendar-day club continuity and backup growth
2026-12-29 | phase3 isolated source, no network or live DB

## Engine continuity (PASS, bounded; not balance certification)

- Source tree (engine src + rules src/dist) SHA-256 `e225baf19d2db6fbb29aa9bdcf4cc5c7e0f081498eb5030863800ec7396b2c71`, lock `753bb705ee2b62a5cf21bd685223867336e82111c716595b08236c55a2535fb8`, Node 24.24.0. Runner identity is in baseline/resume summaries. Fixed seed, LG, REALISTIC difficulty. Reuses the known seven-day proof's seed but does not overwrite it.
- Baseline: 94 bounded chunks, 203.029s, 273 MiB observed peak JS heap. Exactly calendar world days 31–60 in 2027, 160 committed FINAL games (80 KBO, 80 Futures), record revision 160, 320 unique team-game health receipts, exact schedule match, no missing/extra game and no player twice on a day across leagues. Standings reconcile wins/losses, ties, runs/allowed runs. 500 valid world players, 2 current injuries. Re-closing day 60 returns the same world/health/day references without advancing state.
- Midpoint: after 15 closed days, 82 completed games and a nonzero in-progress plate appearance cursor. Immutable checkpoint stored gzip with exact SHA/length. Separate Node resume ran 46 chunks, 133.986s, 259 MiB observed peak heap. Same complete canonical, serialized raw, record and health hashes; all prior finalized records unchanged. Canonical final SHA `e4ed3923916ef7a3b682b0d55fcbde13dd71e60d2514b46265d702a5c8f93a87` and raw final SHA `daa36d4ab79a96d2764e82e9be79f6ec03094cc0e9c6b256cb506c3e9c99b82f`.
- Safety limits: max 1000 chunks, 540s baseline and 550s external timeout; resume external 320s; sampled peak 768 MiB JS heap bound plus 1000 MiB V8 old-space; sampled serialized raw 48 MiB and stored gzip 16 MiB bounds. Outputs only synthetic fixture plus hashes/logs, no raw persisted JSON. Every closed day and every tenth chunk logged. No full season close, 50-season L04, other 11 long-run pathways, general balance or production acceptance claim. Still `RUNNING / INCONCLUSIVE`, seasons closed 0.

## Save growth (confirmed software limitation)

The engine's exact CLUB game is what the API stores in SaveState.club (apps/api/src/club-shell.ts). The L04 checkpoint wrapper is **not** a backup. The runner separately serializes a representative SaveState including the M3 creation metadata and lastClubAdvance, and a representative postBackup snapshot (phase, summary, revision, capturedAt, newline), matching the API structure with synthetic metadata. UTF-8 byte counts, not characters.

| Closed days | FINAL games | M3 shape raw bytes | Backup envelope raw bytes | Backup gzip bytes (level 1) |
|---:|---:|---:|---:|---:|
| 0 | 0 | 828,747 | 829,219 | 80,907 |
| 7 | 40 | 3,654,909 | 3,655,382 | 299,951 |
| 10 | 60 | 5,093,416 | 5,093,889 | 406,087 |
| 12 | 70 | 5,806,643 | 5,807,116 | 459,156 |
| 15 | 80 | 6,503,113 | 6,503,586 | 510,336 |
| 20 | 110 | 8,565,049 | 8,565,522 | 663,129 |
| 24 | 130 | 9,972,024 | 9,972,497 | 765,574 |
| 25 | 140 | 10,675,387 | 10,675,860 | 817,442 |
| 30 | 160 | 12,098,420 | 12,098,893 | 922,391 |

Initial source state warning threshold 5 MiB (5,242,880 bytes; docs design 06 and 28) is exceeded by day12 closed. First **sampled** partial-game backup breach of 10 MiB (10,485,760 bytes) appears after day19/101 finals, 11,123,668 bytes. First fully closed-day breach day25/140 finals; day30 actual CLUB object alone is 12,098,133 bytes. Max sampled in-progress game after day28/154 finals: 16,146,283 bytes including envelope (gzip 1,067,731). Samples every tenth chunk do not claim true earliest possible partial breach or absolute peak. Compression savings do not override the **uncompressed** anti-abuse limit.

At day30 the actual CLUB section sizes are: days 4,578,252; records 3,370,893; world 3,353,669; health 503,785; schedule 214,891; freeAgents 75,349 bytes. In-progress game engine snapshot can temporarily add several MB. The day ledger embeds a canonical string of the same contributions also stored in records (packages/engine/src/kbo-day.ts), allowing repeat-close evidence comparisons; deleting it would change integrity semantics. Keep records, health and evidence intact.

Current source postBackup (apps/api/src/private-files.ts) rejects oversized uncompressed JSON with HTTP 413 FILE_TOO_LARGE, not a truncated backup; S20 specifically reports limit exceeded and unchanged source game. Docs design 70 explicitly calls for a separate server-managed snapshot expansion policy for normal oversized state, NOT removing stats or bypassing untrusted/expanded size safety. API/UI decoder currently enforce the same 10 MiB. No cap change, deduplication or schema migration made in this check. The legitimate extended club backup flow is not ready for this state; the engine continuation itself is proven for this sample. Plan a versioned server-owned manifest with bounded chunks, owner-isolated storage/hash and immutable captured revision, read-compatible migration with original evidence, quota/expiry, restore to new slot, consistent legacy READY behavior, and end-to-end continuity after restore. Keep the existing user-upload/archive cap for untrusted content. Add source-state 5 MiB alert and realistic fixture-driven boundary test before production enablement.

## Reproduction in isolated source
Copy identical engine/rules source and built rules, lock and tsx dependencies; run Node24:

```sh
node --max-old-space-size=1000 --import tsx scripts/verify-club-continuity-30d.mjs baseline <evidence-dir>
node --max-old-space-size=1000 --import tsx scripts/verify-club-continuity-30d.mjs resume <evidence-dir>
```

Preserve baseline+resume logs, summary JSON, midpoint meta and bounded gzip. Do not run against any private production saves. Use timeouts as listed above.

## Local route/compatibility proof (PASS)

A third bounded continuation from the persisted midpoint produced exactly the baseline raw hash, 118.366s / 46 chunks. Final gzip artifact `final-fixture.json.gz`, 921,934 bytes, hash `4ea4085c5d5db2655a8d7b95e8420d682fb556d54bed1c8ab31db69fae50679a`. Decompress with a maximum output length of 48 MiB; raw wrapper length 12,098,352 bytes. Synthetic deterministic game only. Midpoint gzip 645,038 bytes, raw 9,294,621 bytes, Futures game partial play cursor 19. Both are explicitly L04 wrappers.

An isolated phase3 API/db source and dependency copy ran actual Hono HTTP requests with the project's in-memory PGlite test helper; environment cleared except PATH/HOME/NODE_ENV=test, no provider or real DB, no listener. The test inserted the final exact CLUB game in the normal SaveState schema under a synthetic subject. After JSONB round-trip actual state JSON was 12,098,417 bytes. An envelope following actual postBackup snapshot construction with the round-tripped state/summary and a fixed ISO timestamp was 12,098,881 bytes. The real backup POST returned HTTP 413 `FILE_TOO_LARGE`, no private files created, original canonical state hash/revision/updatedAt unchanged, and S13 read returned HTTP 200. Notably the request body is tiny; this is the output backup limit, not the 64 KiB request limit.

The deliberately seeded synthetic legacy `READY` row with complete payload, correct UTF-8 bytes/hash and JSON MIME (not an actual previously created production file) demonstrated a distinct compatibility problem: `intactFile` is false solely for exceeding the cap. Backup list 200 returns that metadata, but download, preview and activate each return 400 `BACKUP_INTEGRITY_ERROR`; no restored slot, original save still intact, stored file body/hash/status unchanged. UI decoder also rejects metadata above 10 MiB (apps/web/src/http.ts). Treat this as a tested hypothetical legacy case, not evidence that any user's actual existing file is oversized. A future managed snapshot protocol must distinguish a valid server-owned large format from corruption and preserve owners, source revision, manifest checks, immutable original data and new-slot semantics.

Exact evidence: `large-backup-api-summary.json`, `large-backup-api.log`, `verify-large-backup-api.mjs`, `save-final-fixture.mjs`, `final-fixture.log`. API source SHA-256 at test: private-files.ts `ecd784874174d94ef39ee0bd1f156b2c9e14a19bd3fd15ed729c600328c5ac1e`; restores.ts `e0ac439d82f8a0a85e39c67439e58f335556ca2a5f93fcac833abefaa48dbcfd`; app.ts `9bbf9c50080f6db3027f60c096e16a65ca8c30646d4f05d75b64a767e7f66981`; save-summary.ts `271d039c52621412fbf51cbfd1c74832a19bef868076fefa534067e8c7ffa9b1`. No product code, live DB, real backup, production cap, remote branch, configuration or user data altered.

Reproduce the route test with the same isolated dependencies, API source, packages/db source and compiled workspace exports:
```sh
# From the isolated project root; fixture input is synthetic and gzip-bounded.
node --max-old-space-size=1000 --import tsx scripts/save-club-continuity-fixture.mjs <evidence-dir>
env -i PATH="$PATH" HOME=/tmp NODE_ENV=test node --max-old-space-size=1000 --import tsx verify-large-backup-api.mjs <evidence-dir>
```
The test retains no database artifact and closes PGlite. Full run including baseline, resume, final fixture generation and local route confirmation remained within the 10–15 minute budget.

## Safe compatibility correction after the reproduced issue

The historical 400 error above was reproduced **before** the follow-up patch. The local follow-up uses owner-only metadata retrieval, an explicit SERVER_RESTORE_REQUIRED policy for oversized preserved rows, and 422 BACKUP_REQUIRES_SERVER_RESTORE for managed recovery paths (not BACKUP_INTEGRITY_ERROR). Smaller backups remain usable; new server-generated v1 ordinary backups still fail with 413 at 10MiB. The old reproducer is retained as historical evidence, not a passing assertion for new behavior. New regressions are `apps/api/test/legacy-backup-safety.test.ts` and `scripts/local-pglite-large-backup-e2e.mjs`. No actual existing oversized file was altered. Production release of complete long-save backup requires an approved server-managed snapshot/recovery path and real metadata inventory; the ordinary cap has not been lifted.
