# Supabase usage and cache maintenance

Check the project's Usage dashboard first: Database Egress measures bytes sent
by database queries; database/disk size measures stored tables, indexes and other
PostgreSQL data. Storage size refers to bucket objects. These are different
metrics and the code review alone cannot identify the billable culprit.

1. Run `usage-diagnostics.sql` (read-only) and record the sizes/version counts.
2. Deploy the read-only discovery and projected recommendation reads first.
   Compare egress per visit and write activity over comparable traffic windows.
3. Apply `migrations/20260928-cache-maintenance.sql` explicitly if desired. It
   installs a restricted cleanup function and removes the named duplicate album
   index only when an equivalent unique index exists. It does not delete rows.
4. Choose the active scoring version from `RECOMMENDATION_ALGORITHM_VERSION`
   in `src/lib/visualEngine.ts` and any rollback versions to retain. Inspect the
   obsolete versions with the diagnostic query before invoking the function.

Call `prune_obsolete_similarity_cache` from an administrative SQL session with
`keep_versions` containing those exact versions and `older_than` set to an agreed
cutoff (at least seven days ago). Each call deletes at most 10,000 rows; repeat
until zero if appropriate. An operator may schedule this with Supabase Cron
after choosing the retained versions. Do not hard-code a guessed current version.

Ordinary PostgreSQL vacuum makes freed space reusable; deleting rows does not
promise an immediate reduction in provisioned disk size. Do not run VACUUM FULL
on a live app as a routine cleanup step.

Discovery no longer seeds or analyzes albums during browsing. Use the existing
`catalog:populate` worker / authenticated indexing endpoint to add analyzed
artwork. Forced recommendation rebuilds now require `Authorization: Bearer
<INDEXING_SECRET>`; the population worker already supplies this header.

Cold discovery still reads a bounded catalog (up to 2,000 remote albums) for
the existing curated scoring and vector-validation contract. The five-minute
process cache and HTTP cache reduce repeated reads; they are not a replacement
for eventual SQL-side discovery at larger catalog sizes.
