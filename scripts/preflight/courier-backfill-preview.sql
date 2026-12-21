-- READ ONLY dry-run of scripts/backfill-shipment-courier.ts (same rules as matchCourierId):
-- exact normalized name; phone must match when the shipment has one; only a single candidate counts.
-- Run: npx supabase db query --remote=<project-ref> --read-only --output-format json -f scripts/preflight/courier-backfill-preview.sql
WITH c AS (
  SELECT id, name,
         lower(trim(regexp_replace(name, '\s+', ' ', 'g'))) AS n,
         CASE WHEN regexp_replace(phone, '\D', '', 'g') LIKE '972%'
              THEN '0' || substr(regexp_replace(phone, '\D', '', 'g'), 4)
              ELSE regexp_replace(phone, '\D', '', 'g') END AS p
  FROM "Courier"
),
s AS (
  SELECT id,
         lower(trim(regexp_replace(coalesce("courierName", ''), '\s+', ' ', 'g'))) AS n,
         CASE WHEN regexp_replace(coalesce("courierPhone", ''), '\D', '', 'g') LIKE '972%'
              THEN '0' || substr(regexp_replace(coalesce("courierPhone", ''), '\D', '', 'g'), 4)
              ELSE regexp_replace(coalesce("courierPhone", ''), '\D', '', 'g') END AS p
  FROM "Shipment"
  WHERE coalesce(trim("courierName"), '') <> ''
),
m AS (
  SELECT s.id, count(c.id) AS candidates, min(c.name) AS courier
  FROM s LEFT JOIN c ON c.n = s.n AND (s.p = '' OR c.p = s.p)
  GROUP BY s.id
)
SELECT json_build_object(
  'shipments_with_courier_name', (SELECT count(*) FROM s),
  'would_assign', (SELECT count(*) FROM m WHERE candidates = 1),
  'ambiguous', (SELECT count(*) FROM m WHERE candidates > 1),
  'no_match', (SELECT count(*) FROM m WHERE candidates = 0),
  'per_courier', (SELECT coalesce(json_object_agg(courier, n), '{}'::json)
                  FROM (SELECT courier, count(*) n FROM m WHERE candidates = 1 GROUP BY courier) x),
  'unmatched_names', (SELECT coalesce(json_object_agg(n, k), '{}'::json)
                      FROM (SELECT s.n, count(*) k FROM s JOIN m ON m.id = s.id WHERE m.candidates <> 1 GROUP BY s.n ORDER BY count(*) DESC LIMIT 20) y)
) AS courier_backfill_preview;
