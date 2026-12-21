-- OPAL LAB upgrade preflight — READ ONLY. Single SELECT, no writes.
-- Run: npx supabase db query --remote=<project-ref> --read-only --output-format json -f scripts/preflight/preflight-readonly.sql
SELECT json_build_object(
  'database', current_database(),
  'server_version', current_setting('server_version'),
  'migrations', (
    SELECT coalesce(json_agg(json_build_object(
      'name', migration_name,
      'finished', finished_at IS NOT NULL,
      'rolled_back', rolled_back_at IS NOT NULL,
      'applied_steps', applied_steps_count
    ) ORDER BY migration_name), '[]'::json)
    FROM "_prisma_migrations"
  ),
  'public_columns', (
    SELECT coalesce(json_agg(json_build_object(
      't', table_name, 'c', column_name, 'type', udt_name, 'nullable', is_nullable = 'YES'
    ) ORDER BY table_name, ordinal_position), '[]'::json)
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name <> '_prisma_migrations'
  ),
  'enums', (
    SELECT coalesce(json_object_agg(typname, vals), '{}'::json) FROM (
      SELECT t.typname, json_agg(e.enumlabel ORDER BY e.enumsortorder) AS vals
      FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
      JOIN pg_namespace n ON n.oid = t.typnamespace AND n.nspname = 'public'
      GROUP BY t.typname
    ) x
  ),
  'upgrade_objects_already_present', json_build_object(
    'OrderProductionSelection_table', to_regclass('public."OrderProductionSelection"') IS NOT NULL,
    'Patient_idNumber', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='Patient' AND column_name='idNumber'),
    'Shipment_courierId', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='Shipment' AND column_name='courierId'),
    'Courier_userId', EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='Courier' AND column_name='userId')
  ),
  'counts', json_build_object(
    'users', (SELECT count(*) FROM "User"),
    'active_users', (SELECT count(*) FROM "User" WHERE "isActive"),
    'doctors', (SELECT count(*) FROM "Doctor"),
    'patients', (SELECT count(*) FROM "Patient"),
    'orders', (SELECT count(*) FROM "Order"),
    'orders_by_status', (SELECT json_object_agg(status, n) FROM (SELECT status, count(*) n FROM "Order" GROUP BY status) s),
    'shipments', (SELECT count(*) FROM "Shipment"),
    'shipments_with_courier_name', (SELECT count(*) FROM "Shipment" WHERE coalesce(trim("courierName"), '') <> ''),
    'couriers', (SELECT count(*) FROM "Courier"),
    'active_couriers', (SELECT count(*) FROM "Courier" WHERE "isActive"),
    'payments', (SELECT count(*) FROM "Payment"),
    'catalog_options', (SELECT count(*) FROM "OrderCatalogOption"),
    'latest_order_serial', (SELECT "serialNumber" FROM "Order" ORDER BY "createdAt" DESC LIMIT 1),
    'latest_order_at', (SELECT max("createdAt") FROM "Order")
  ),
  'compat', json_build_object(
    'catalog_group_IMAGE_ONLY_in_use', (SELECT count(*) FROM "OrderCatalogOption" WHERE "group" = 'IMAGE_ONLY'),
    'courier_duplicate_name_phone', (
      SELECT count(*) FROM (
        SELECT lower(trim(name)), regexp_replace(coalesce(phone, ''), '\D', '', 'g')
        FROM "Courier" GROUP BY 1, 2 HAVING count(*) > 1
      ) d
    ),
    'usernames_like_courier_placeholder', (SELECT count(*) FROM "User" WHERE email LIKE '%@couriers.opal.local'),
    'shipments_by_order_status', (SELECT json_object_agg(status, n) FROM (SELECT o.status, count(*) n FROM "Shipment" sh JOIN "Order" o ON o.id = sh."orderId" GROUP BY o.status) s),
    'shipments_open', (SELECT count(*) FROM "Shipment" WHERE "shippedAt" IS NOT NULL AND "deliveredAt" IS NULL)
  ),
  'storage_buckets', (
    SELECT coalesce(json_agg(json_build_object(
      'id', id, 'public', public, 'file_size_limit', file_size_limit, 'allowed_mime_types', allowed_mime_types
    )), '[]'::json)
    FROM storage.buckets WHERE id IN ('order-files', 'inventory-images')
  ),
  'storage_object_counts', (
    SELECT coalesce(json_object_agg(bucket_id, n), '{}'::json)
    FROM (SELECT bucket_id, count(*) n FROM storage.objects WHERE bucket_id IN ('order-files', 'inventory-images') GROUP BY bucket_id) o
  )
) AS preflight;
