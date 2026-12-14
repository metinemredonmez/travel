-- RSVP ve üye listesi (GRP-04 AC1, AC4; GRP-05 AC2'nin okuma yarısı; PRD §6.2 "RSVP ve kendi kısıtlarını girme";
-- 41 §3.6; 43-openapi putMyRsvp, listMembers; AZ-01, AZ-02, API-02, BUS-02).
-- - Üye yalnız kendi satırının RSVP sütunlarını günceller: satır politikası aktörün etkin üyeliklerini, sütun izni
--   yalnız `rsvp`, `pets_count`, `pets_size`, `car_seats`, `updated_at` ve `version`'ı açar. Rol, hesap, misafir
--   e-postası ve ayrılma sütunları bu yoldan değişmez; başka üyenin satırı politikadan geçmez (iki bariyer).
-- - Kısıt satırını api doğrudan okuyamaz. İki görünüm var (41 §3.6):
--   - `v_member_constraint_self`: aktörün kendi kısıtları, tam (koordinat hücresi ve bütçe dahil).
--   - `v_member_constraint_peer`: aktörün planlarındaki etkin üyelerin özeti: ilçe adı, menzil, "bütçe kısıtı var"
--     ve şart etiketleri. Hücre, ilçe kimliği, bütçe tutarı ve tercih etiketleri yok (GRP-05 AC2, API-02).
--   Görünümler sahip yetkisiyle çalışır; kapsam koşulu görünümün içindedir ve `security_barrier` ile korunur.
-- - Kısıt yazma ucu (putMyConstraints) GRP-05 dilimindedir; bu dilim yalnız okur.

-- migrate:up

CREATE POLICY trip_member_self_update ON trips.trip_member FOR UPDATE TO app_api
  USING (id = ANY ((SELECT trips.actor_member_ids())::uuid[]))
  WITH CHECK (id = ANY ((SELECT trips.actor_member_ids())::uuid[]));

CREATE VIEW trips.v_member_constraint_self WITH (security_barrier = true) AS
SELECT c.member_id, c.trip_id, c.origin_cell_id, c.district_id, c.district_name, c.max_drive_minutes,
       c.budget_pp_max_kurus, c.budget_mode, c.required_tags, c.preferred_tags, c.updated_at, c.version
  FROM trips.member_constraint c
 WHERE c.member_id = ANY ((SELECT trips.actor_member_ids())::uuid[]);

CREATE VIEW trips.v_member_constraint_peer WITH (security_barrier = true) AS
SELECT c.member_id, c.trip_id, c.district_name, c.max_drive_minutes,
       (c.budget_pp_max_kurus IS NOT NULL) AS has_budget, c.required_tags
  FROM trips.member_constraint c
  JOIN trips.trip_member m ON m.trip_id = c.trip_id AND m.id = c.member_id
 WHERE m.removed_at IS NULL
   AND c.trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]);

-- migrate:down

DROP VIEW trips.v_member_constraint_peer;
DROP VIEW trips.v_member_constraint_self;
DROP POLICY trip_member_self_update ON trips.trip_member;
