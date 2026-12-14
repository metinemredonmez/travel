-- migrate:up
-- Paylaşım kartı verisi (GRP-12 AC1; 43-openapi getInviteOgImage, getTripOgImage; AZ-04, API-02).
-- Kimliksiz önizleyiciler (WhatsApp) görseli çektiği için okuma iki dar SECURITY DEFINER fonksiyonla yapılır; tablo
-- yetkisi verilmez. Dönen alanlar yalnız kartın alanlarıdır: plan adı, bölge adı, tarih aralığı, (karar varsa ve tesis
-- yayındaysa) tesis adı; imza denetimi için plan sürümü (davet) ve geçerli karar kimliği (karar sayfası). Üye adı, sayısı ve iletişim bilgisi yok.
-- - Tarih: karar varsa karar tarihleri, yoksa planın tarih aralığı.
-- - Davet kartı yalnız geçerli davette (iptal, süre ve kullanım sınırı önizlemeyle aynı); plan kartı silinmemiş ve
--   iptal ya da arşiv durumunda olmayan planda döner. Diğer her durumda satır yok (çağıran aynı 404'ü verir).

CREATE FUNCTION trips.share_card_fields(p_trip_id uuid)
RETURNS TABLE (trip_id uuid, title text, region_name text, start_date date, end_date date, place_name text,
               decision_id uuid, trip_version integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT t.id, t.title, r.name,
         coalesce(d.start_date, lower(t.date_window)),
         coalesce(d.end_date, upper(t.date_window) - 1),
         CASE WHEN d.id IS NOT NULL AND EXISTS (SELECT 1 FROM catalog.v_published_place p WHERE p.id = d.place_id)
              THEN d.plan_snapshot ->> 'placeName' END,
         d.id,
         t.version
    FROM trips.trip t
    LEFT JOIN catalog.region r ON r.id = t.region_hint_id AND r.status = 'active'
    LEFT JOIN trips.trip_decision d ON d.id = t.current_decision_id AND d.superseded_at IS NULL
   WHERE t.id = p_trip_id
     AND t.deleted_at IS NULL
     AND t.status IN ('draft', 'planning', 'decided', 'completed');
$$;
REVOKE ALL ON FUNCTION trips.share_card_fields(uuid) FROM PUBLIC;

CREATE FUNCTION trips.invite_share_card(p_invite_id uuid)
RETURNS TABLE (trip_id uuid, title text, region_name text, start_date date, end_date date, place_name text,
               decision_id uuid, trip_version integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT c.*
    FROM trips.trip_invite i
    CROSS JOIN LATERAL trips.share_card_fields(i.trip_id) c
    JOIN trips.trip t ON t.id = i.trip_id
   WHERE i.id = p_invite_id
     AND i.purpose = 'trip_join'
     AND i.revoked_at IS NULL
     AND i.expires_at > now()
     AND (i.max_uses IS NULL OR i.use_count < i.max_uses)
     AND t.status IN ('draft', 'planning', 'decided');
$$;
REVOKE ALL ON FUNCTION trips.invite_share_card(uuid) FROM PUBLIC;

CREATE FUNCTION trips.trip_share_card(p_trip_id uuid)
RETURNS TABLE (trip_id uuid, title text, region_name text, start_date date, end_date date, place_name text,
               decision_id uuid, trip_version integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT * FROM trips.share_card_fields(p_trip_id);
$$;
REVOKE ALL ON FUNCTION trips.trip_share_card(uuid) FROM PUBLIC;

-- migrate:down
DROP FUNCTION trips.trip_share_card(uuid);
DROP FUNCTION trips.invite_share_card(uuid);
DROP FUNCTION trips.share_card_fields(uuid);
