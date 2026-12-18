-- migrate:up
-- Paylaşım kartında oylama durumu ve katılım (BE-A G-03; denetim O-08; AKILLI_OZELLIKLER A-22; PRD GRP-12 AC1,
-- GRP-02 AC5; sahip kararı 18.12.2026: "PRD'ye uy").
-- - Davet kartı: tarih ya da bölge boşsa yerine oylama durumu çizilir ("Tarih oylaması sürüyor"). Üye adı ve sayısı
--   dönmez (GRP-02 AC5): sayı bu fonksiyonun çıktısında hiç yok.
-- - Plan kartı: aynı durum; karar verilmişse katılım sayısı (katılıyorum diyen etkin üye sayısı, `rsvpCounts.going`
--   ile aynı tanım). Ad yok.
-- - İmza mesajı değişmez: kart adresleri aynı kalır. Görsel önbelleği içerik özetiyle anahtarlandığı için yeni alanlar
--   yeni görsel üretir.

CREATE FUNCTION trips.share_card_status(p_trip_id uuid)
RETURNS TABLE (date_poll_open boolean, plan_poll_open boolean, going_count integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM trips.poll p WHERE p.trip_id = p_trip_id AND p.type = 'date' AND p.status = 'open'),
         EXISTS (SELECT 1 FROM trips.poll p WHERE p.trip_id = p_trip_id AND p.type = 'plan' AND p.status = 'open'),
         (SELECT count(*)::integer FROM trips.trip_member m
           WHERE m.trip_id = p_trip_id AND m.rsvp = 'going' AND m.removed_at IS NULL);
$$;
REVOKE ALL ON FUNCTION trips.share_card_status(uuid) FROM PUBLIC;

DROP FUNCTION trips.trip_share_card(uuid, text);
DROP FUNCTION trips.invite_share_card(uuid, text);

-- Plan kartı: katılım yalnız karar verilmişse (karar yoksa NULL).
CREATE FUNCTION trips.trip_share_card(p_trip_id uuid, p_sig text)
RETURNS TABLE (title text, region_name text, start_date date, end_date date, place_name text, decided boolean,
               date_poll_open boolean, plan_poll_open boolean, going_count integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT c.title, c.region_name, c.start_date, c.end_date, c.place_name, c.decision_id IS NOT NULL,
         s.date_poll_open, s.plan_poll_open, CASE WHEN c.decision_id IS NOT NULL THEN s.going_count END
    FROM trips.share_card_fields(p_trip_id) c
    CROSS JOIN LATERAL trips.share_card_status(c.trip_id) s
   WHERE trips.share_card_sig_ok(p_sig, 'trip|' || c.trip_id || '|' || coalesce(c.decision_id::text, '-'));
$$;
REVOKE ALL ON FUNCTION trips.trip_share_card(uuid, text) FROM PUBLIC;

-- Davet kartı: oylama durumu var, sayı yok (GRP-02 AC5).
CREATE FUNCTION trips.invite_share_card(p_invite_id uuid, p_sig text)
RETURNS TABLE (title text, region_name text, start_date date, end_date date, place_name text, decided boolean,
               date_poll_open boolean, plan_poll_open boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT c.title, c.region_name, c.start_date, c.end_date, c.place_name, c.decision_id IS NOT NULL,
         s.date_poll_open, s.plan_poll_open
    FROM trips.trip_invite i
    CROSS JOIN LATERAL trips.share_card_fields(i.trip_id) c
    CROSS JOIN LATERAL trips.share_card_status(i.trip_id) s
    JOIN trips.trip t ON t.id = i.trip_id
   WHERE i.id = p_invite_id
     AND i.purpose = 'trip_join'
     AND i.revoked_at IS NULL
     AND i.expires_at > now()
     AND (i.max_uses IS NULL OR i.use_count < i.max_uses)
     AND t.status IN ('draft', 'planning', 'decided')
     AND trips.share_card_sig_ok(p_sig, 'invite|' || i.id || '|' || c.trip_version);
$$;
REVOKE ALL ON FUNCTION trips.invite_share_card(uuid, text) FROM PUBLIC;

-- migrate:down
DROP FUNCTION trips.trip_share_card(uuid, text);
DROP FUNCTION trips.invite_share_card(uuid, text);
DROP FUNCTION trips.share_card_status(uuid);

CREATE FUNCTION trips.trip_share_card(p_trip_id uuid, p_sig text)
RETURNS TABLE (title text, region_name text, start_date date, end_date date, place_name text, decided boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT c.title, c.region_name, c.start_date, c.end_date, c.place_name, c.decision_id IS NOT NULL
    FROM trips.share_card_fields(p_trip_id) c
   WHERE trips.share_card_sig_ok(p_sig, 'trip|' || c.trip_id || '|' || coalesce(c.decision_id::text, '-'));
$$;
REVOKE ALL ON FUNCTION trips.trip_share_card(uuid, text) FROM PUBLIC;

CREATE FUNCTION trips.invite_share_card(p_invite_id uuid, p_sig text)
RETURNS TABLE (title text, region_name text, start_date date, end_date date, place_name text, decided boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT c.title, c.region_name, c.start_date, c.end_date, c.place_name, c.decision_id IS NOT NULL
    FROM trips.trip_invite i
    CROSS JOIN LATERAL trips.share_card_fields(i.trip_id) c
    JOIN trips.trip t ON t.id = i.trip_id
   WHERE i.id = p_invite_id
     AND i.purpose = 'trip_join'
     AND i.revoked_at IS NULL
     AND i.expires_at > now()
     AND (i.max_uses IS NULL OR i.use_count < i.max_uses)
     AND t.status IN ('draft', 'planning', 'decided')
     AND trips.share_card_sig_ok(p_sig, 'invite|' || i.id || '|' || c.trip_version);
$$;
REVOKE ALL ON FUNCTION trips.invite_share_card(uuid, text) FROM PUBLIC;
