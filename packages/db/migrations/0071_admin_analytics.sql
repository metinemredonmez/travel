-- migrate:up
-- Raporlar ekranı (ADM-10, A-20; PLT-01, G-16; 23.12.2026). Kontroller: AZ-01, AZ-05, DAT-01, RES-01.
--
-- Bugüne dek yalnız operatör komutuyla (`cli/analytics-report.ts`, sahip rol) okunan sayılar panele açılır. Panel analitik
-- ve arama tablolarını OKUYAMAZ; yalnız toplu sayı döndüren migrator sahipli fonksiyonlar açılır. Takma kimlik, plan,
-- kullanıcı, konum hücresi ve arama satırı dönmez.
--
-- 1. `admin_north_star`: haftalık karar verilmiş grup planı (30-prd §13); boş hafta sıfırdır.
-- 2. `admin_analytics_counters`, `admin_analytics_consented`: olay × gün × boyut sayaçları; rızalı olay satırı ve farklı kişi sayısı.
-- 3. `admin_search_demand`: talep haritası. Boyutlar: çıkış ilçesi, bölge, his etiketi, konaklama türü, sürüş üst sınırı;
--    her değer için arama, boş sonuç ve kapsam dışı sayısı. Üçten az araması olan değer tek başına görünmez, `other`
--    satırında toplanır (küçük sayı kişiyi ele verebilir; DAT-01). `other` da üçten azsa hiç yazılmaz.
--    Süzgeç `expires_at` üzerinden (0009: her zaman `created_at` + 30 gün): var olan indeks kullanılır.

CREATE FUNCTION platform.admin_north_star(p_weeks integer) RETURNS TABLE (week_start date, decided_trips integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_weeks IS NULL OR p_weeks NOT BETWEEN 1 AND 104 THEN
    RAISE EXCEPTION 'weeks must be between 1 and 104' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT w.d::date, coalesce(n.decided_trips, 0)::integer
    FROM generate_series(
           date_trunc('week', now() AT TIME ZONE 'Europe/Istanbul') - make_interval(weeks => p_weeks - 1),
           date_trunc('week', now() AT TIME ZONE 'Europe/Istanbul'), interval '7 days') AS w(d)
    LEFT JOIN platform.v_north_star_weekly n ON n.week_start = w.d::date
   ORDER BY 1;
END
$$;
REVOKE ALL ON FUNCTION platform.admin_north_star(integer) FROM PUBLIC;

CREATE FUNCTION platform.admin_analytics_counters(p_days integer)
RETURNS TABLE (event_name text, day date, dimension text, total bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 90 THEN
    RAISE EXCEPTION 'days must be between 1 and 90' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT c.event_name, c.day, c.dimension, c.count
    FROM platform.analytics_counter c
   WHERE c.day > (now() AT TIME ZONE 'Europe/Istanbul')::date - p_days
   ORDER BY 1, 2, 3;
END
$$;
REVOKE ALL ON FUNCTION platform.admin_analytics_counters(integer) FROM PUBLIC;

CREATE FUNCTION platform.admin_analytics_consented(p_days integer)
RETURNS TABLE (event_name text, events bigint, actors bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 90 THEN
    RAISE EXCEPTION 'days must be between 1 and 90' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  SELECT e.event_name, count(*), count(DISTINCT e.actor_ref)
    FROM platform.analytics_event e
   WHERE e.occurred_at > now() - make_interval(days => p_days)
   GROUP BY 1 ORDER BY 1;
END
$$;
REVOKE ALL ON FUNCTION platform.admin_analytics_consented(integer) FROM PUBLIC;

-- Tek çağrıda bütün boyutlar. `dim`: total, day, origin, region, vibe, accommodation, drive. `total` satırında `extra`
-- grup planından açılan arama sayısıdır; diğerlerinde 0.
CREATE FUNCTION platform.admin_search_demand(p_days integer, p_min integer)
RETURNS TABLE (dim text, key text, label text, searches integer, empty integer, uncovered integer, extra integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 30 OR p_min IS NULL OR p_min NOT BETWEEN 3 AND 50 THEN
    RAISE EXCEPTION 'days must be between 1 and 30, minimum group between 3 and 50' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
  WITH s AS MATERIALIZED (
    SELECT r.id, r.created_at, r.origin_district_id, r.max_drive_minutes, r.vibe_tags, r.accommodation_types,
           CASE WHEN cardinality(r.region_ids) > 0 THEN r.region_ids ELSE r.coverage_region_ids END AS regions,
           r.result_count = 0 AS is_empty, NOT r.in_coverage AS is_uncovered, r.source = 'group' AS is_group
      FROM radar.radar_search r
     WHERE r.expires_at > now() + interval '30 days' - make_interval(days => p_days)
  ), rows AS (
    SELECT 'origin' AS d, coalesce(g.slug, 'unknown') AS k,
           CASE WHEN g.id IS NULL THEN 'unknown' ELSE g.district_name || ', ' || g.province_name END AS l, s.*
      FROM s LEFT JOIN geo.district g ON g.id = s.origin_district_id
    UNION ALL
    SELECT 'region', coalesce(c.slug, 'unknown'), coalesce(c.name, 'unknown'), s.*
      FROM s LEFT JOIN LATERAL unnest(s.regions) AS x(region_id) ON true LEFT JOIN catalog.region c ON c.id = x.region_id
    UNION ALL
    SELECT 'vibe', v.t ->> 'tag', coalesce(t.label_tr, v.t ->> 'tag'), s.*
      FROM s CROSS JOIN LATERAL jsonb_array_elements(s.vibe_tags) AS v(t) LEFT JOIN catalog.tag t ON t.code = v.t ->> 'tag'
    UNION ALL
    SELECT 'accommodation', a.code, a.code, s.*
      FROM s CROSS JOIN LATERAL unnest(s.accommodation_types) AS a(code)
    UNION ALL
    SELECT 'drive', coalesce(s.max_drive_minutes::text, 'unknown'), coalesce(s.max_drive_minutes::text, 'unknown'), s.* FROM s
  ), grouped AS (
    SELECT r.d, r.k, r.l, count(DISTINCT r.id)::integer AS n, count(DISTINCT r.id) FILTER (WHERE r.is_empty)::integer AS e,
           count(DISTINCT r.id) FILTER (WHERE r.is_uncovered)::integer AS u
      FROM rows r GROUP BY 1, 2, 3
  ), folded AS (
    SELECT g.d, CASE WHEN g.n < p_min THEN 'other' ELSE g.k END AS k, CASE WHEN g.n < p_min THEN 'other' ELSE g.l END AS l,
           sum(g.n)::integer AS n, sum(g.e)::integer AS e, sum(g.u)::integer AS u
      FROM grouped g GROUP BY 1, 2, 3
  )
  SELECT 'total', '', '', count(*)::integer, count(*) FILTER (WHERE s.is_empty)::integer,
         count(*) FILTER (WHERE s.is_uncovered)::integer, count(*) FILTER (WHERE s.is_group)::integer FROM s
  UNION ALL
  SELECT 'day', to_char(x.d, 'YYYY-MM-DD'), '', count(s.id)::integer, count(s.id) FILTER (WHERE s.is_empty)::integer,
         count(s.id) FILTER (WHERE s.is_uncovered)::integer, 0
    FROM generate_series((now() AT TIME ZONE 'Europe/Istanbul')::date - (p_days - 1), (now() AT TIME ZONE 'Europe/Istanbul')::date,
                         interval '1 day') AS x(d)
    LEFT JOIN s ON (s.created_at AT TIME ZONE 'Europe/Istanbul')::date = x.d::date
   GROUP BY x.d
  UNION ALL
  SELECT f.d, f.k, f.l, f.n, f.e, f.u, 0 FROM folded f WHERE f.n >= p_min;
END
$$;
REVOKE ALL ON FUNCTION platform.admin_search_demand(integer, integer) FROM PUBLIC;

-- migrate:down
DROP FUNCTION platform.admin_search_demand(integer, integer);
DROP FUNCTION platform.admin_analytics_consented(integer);
DROP FUNCTION platform.admin_analytics_counters(integer);
DROP FUNCTION platform.admin_north_star(integer);
