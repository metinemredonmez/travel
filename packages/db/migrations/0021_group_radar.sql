-- migrate:up
-- Grup radarı (GRP-05 AC3–AC7; PRD §4.3 yol bileşeni; 40 §6.1; 41 radar.radar_search, trips.member_constraint).
-- - trips.group_radar_members(trip): grup radarının girdisi. Aktörün etkin üyesi olduğu planda, RSVP'si `going` ya da
--   `maybe` olan etkin üyeler ile organizatör (AC6: organizatörün kısıtları her zaman dahil). api tabloyu okuyamaz;
--   üye kısıtları yalnız bu fonksiyonla ve yalnız sunucunun hesabı için gelir, yanıta girmez (AC2, API-02).
--   Plan aktörün planı değilse boş döner (fail-closed; AZ-02).
-- - radar.radar_search: grup araması (`source = 'group'`) planın etkin üyelerine görünür; yalnız üye kendi
--   bağlamıyla (kullanıcı ya da misafir) ve kendi planına ekleyebilir. `group_summary`: katılan ve kısıt girmeyen
--   üye sayısı, bütçe uygulandı mı ve kipi (AC6). Tutar ve üye kimliği yok.
-- - trips.poll_option: tarih seçeneği okunur (`dateOptionId`, AC5); izin grants.sql'de.

CREATE FUNCTION trips.group_radar_members(p_trip uuid)
RETURNS TABLE (
  member_id            uuid,
  role                 text,
  rsvp                 text,
  pets_count           smallint,
  pets_size            text,
  has_constraints      boolean,
  origin_cell_id       bigint,
  district_id          uuid,
  max_drive_minutes    smallint,
  budget_pp_max_kurus  bigint,
  budget_mode          text,
  required_tags        text[],
  preferred_tags       text[]
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.id, m.role, m.rsvp, m.pets_count, m.pets_size, c.member_id IS NOT NULL,
         c.origin_cell_id, c.district_id, c.max_drive_minutes, c.budget_pp_max_kurus, c.budget_mode,
         coalesce(c.required_tags, '{}'), coalesce(c.preferred_tags, '{}')
    FROM trips.trip_member m
    LEFT JOIN trips.member_constraint c ON c.member_id = m.id AND c.trip_id = m.trip_id
   WHERE m.trip_id = p_trip
     AND m.removed_at IS NULL
     AND (m.rsvp IN ('going', 'maybe') OR m.role = 'organizer')
     AND p_trip = ANY (trips.actor_trip_ids())
   ORDER BY m.id;
$$;

ALTER TABLE radar.radar_search ADD COLUMN group_summary jsonb;
ALTER TABLE radar.radar_search ADD CONSTRAINT radar_search_trip_summary_ck CHECK (
  (source = 'group') = (group_summary IS NOT NULL)
  AND (group_summary IS NULL OR jsonb_typeof(group_summary) = 'object'));

DROP POLICY radar_search_read ON radar.radar_search;
DROP POLICY radar_search_write ON radar.radar_search;
-- Form ve AI aramaları değişmedi (0012). Grup araması: planın etkin üyeleri okur.
CREATE POLICY radar_search_read ON radar.radar_search FOR SELECT TO app_api
  USING ((source <> 'group'
          AND (actor_kind = 'anonymous'
               OR (current_setting('app.actor_kind', true) = 'user'
                   AND user_id = nullif(current_setting('app.user_id', true), '')::uuid)))
         OR (source = 'group' AND trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])));
-- Grup araması: kayıt aktörün kendi türüyle (kullanıcı kimliği eşleşir, misafirde kimlik yok) ve aktörün planına.
CREATE POLICY radar_search_write ON radar.radar_search FOR INSERT TO app_api
  WITH CHECK ((source <> 'group'
               AND ((actor_kind = 'anonymous' AND current_setting('app.actor_kind', true) = 'anonymous')
                    OR (actor_kind = 'user' AND current_setting('app.actor_kind', true) = 'user'
                        AND user_id = nullif(current_setting('app.user_id', true), '')::uuid)))
              OR (source = 'group'
                  AND trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])
                  AND ((actor_kind = 'user' AND current_setting('app.actor_kind', true) = 'user'
                        AND user_id = nullif(current_setting('app.user_id', true), '')::uuid)
                       OR (actor_kind = 'guest' AND current_setting('app.actor_kind', true) = 'guest'))));

-- migrate:down
DROP POLICY radar_search_read ON radar.radar_search;
DROP POLICY radar_search_write ON radar.radar_search;
CREATE POLICY radar_search_read ON radar.radar_search FOR SELECT TO app_api
  USING (actor_kind = 'anonymous'
         OR (current_setting('app.actor_kind', true) = 'user'
             AND user_id = nullif(current_setting('app.user_id', true), '')::uuid));
CREATE POLICY radar_search_write ON radar.radar_search FOR INSERT TO app_api
  WITH CHECK ((actor_kind = 'anonymous' AND current_setting('app.actor_kind', true) = 'anonymous')
              OR (actor_kind = 'user' AND current_setting('app.actor_kind', true) = 'user'
                  AND user_id = nullif(current_setting('app.user_id', true), '')::uuid));
DELETE FROM radar.radar_search WHERE source = 'group';
ALTER TABLE radar.radar_search DROP CONSTRAINT radar_search_trip_summary_ck;
ALTER TABLE radar.radar_search DROP COLUMN group_summary;
DROP FUNCTION trips.group_radar_members(uuid);
