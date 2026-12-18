-- migrate:up
-- AI işlem kaydı ve kapatma anahtarları (BE-A G-02; AKILLI_OZELLIKLER_VE_AI_ONERILERI §5.1 A-09; 42 §14; AZ-01, AZ-04,
-- BUS-02, LOG-01). AB Yapay Zekâ Yasası md. 50 şeffaflık yükümlülüğüyle aynı yönde **[HUKUK-UZMAN]**.
-- - `trips.trip.ai_enabled`: plan için AI anahtarı. Organizatör ve ortak organizatör `PATCH /v1/trips/{id}`
--   (`settings.aiEnabled`) ile kapatır; kapalıyken plandaki AI özellikleri şablona döner.
-- - `identity.app_user.ai_enabled`: kişisel AI anahtarı (`PATCH /v1/me`). Kapalıyken kişinin kendi istekleri AI'a gitmez.
-- - `trips.ai_action`: plandaki her AI çıktısı (bugün grup kararı özeti; AI-04). Kim istedi, model ve istem sürümü,
--   maskeli girdi özeti (yalnız sayılar), çıktı metni ve maliyet. Organizatör onaylayınca gruba yayımlanır (onaylayan ve
--   zaman kaydedilir); yayımlanan ya da taslak çıktı geri alınır. Aynı oy durumu için tek etkin satır (aynı çıktı
--   yeniden yazılmaz). Satır planla birlikte silinir.

ALTER TABLE trips.trip ADD COLUMN ai_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE identity.app_user ADD COLUMN ai_enabled boolean NOT NULL DEFAULT true;

CREATE TABLE trips.ai_action (
  id                      uuid        NOT NULL DEFAULT uuidv7(),
  trip_id                 uuid        NOT NULL REFERENCES trips.trip (id) ON DELETE CASCADE,
  feature                 text        NOT NULL,
  requested_by_member_id  uuid        NOT NULL,
  model_id                text        NOT NULL,
  prompt_version          text        NOT NULL,
  input_summary           text        NOT NULL,
  output_text             text        NOT NULL,
  facts_digest            text        NOT NULL,
  cost_micros             bigint      NOT NULL DEFAULT 0,
  status                  text        NOT NULL DEFAULT 'draft',
  approved_by_member_id   uuid,
  approved_at             timestamptz,
  withdrawn_by_member_id  uuid,
  withdrawn_at            timestamptz,
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  version                 integer     NOT NULL DEFAULT 1,
  CONSTRAINT ai_action_pk PRIMARY KEY (id),
  CONSTRAINT ai_action_requested_by_fk FOREIGN KEY (trip_id, requested_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT ai_action_approved_by_fk FOREIGN KEY (trip_id, approved_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT ai_action_withdrawn_by_fk FOREIGN KEY (trip_id, withdrawn_by_member_id)
    REFERENCES trips.trip_member (trip_id, id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT ai_action_feature_ck CHECK (feature IN ('decision_summary')),
  CONSTRAINT ai_action_status_ck CHECK (status IN ('draft', 'published', 'superseded', 'withdrawn')),
  CONSTRAINT ai_action_model_ck CHECK (char_length(model_id) BETWEEN 1 AND 100 AND char_length(prompt_version) BETWEEN 1 AND 60),
  CONSTRAINT ai_action_input_ck CHECK (char_length(input_summary) BETWEEN 1 AND 300 AND input_summary !~ '[\r\n]'),
  CONSTRAINT ai_action_output_ck CHECK (char_length(output_text) BETWEEN 1 AND 2000 AND output_text IS NFC NORMALIZED),
  CONSTRAINT ai_action_digest_ck CHECK (facts_digest ~ '^[0-9a-f]{32}$'),
  CONSTRAINT ai_action_cost_ck CHECK (cost_micros >= 0),
  -- Onaylayan ve zamanı birlikte: taslakta yok, yayımlanmış ve yerini bırakmışta var; geri alınanda önceki duruma bağlı.
  CONSTRAINT ai_action_approved_ck CHECK (
    (approved_by_member_id IS NULL) = (approved_at IS NULL)
    AND CASE status WHEN 'draft' THEN approved_by_member_id IS NULL
                    WHEN 'withdrawn' THEN true
                    ELSE approved_by_member_id IS NOT NULL END),
  CONSTRAINT ai_action_withdrawn_ck CHECK (
    (status = 'withdrawn') = (withdrawn_by_member_id IS NOT NULL AND withdrawn_at IS NOT NULL)),
  CONSTRAINT ai_action_version_ck CHECK (version >= 1)
);
CREATE INDEX ai_action_trip_idx ON trips.ai_action (trip_id, created_at DESC, id DESC);
-- Aynı plan, özellik ve oy durumu için tek etkin satır (taslak ya da yayımlanmış); geri alınan yeniden üretilebilir.
CREATE UNIQUE INDEX ai_action_active_uq ON trips.ai_action (trip_id, feature, facts_digest)
  WHERE status IN ('draft', 'published');
-- Plan ve özellik başına tek yayımlanmış çıktı.
CREATE UNIQUE INDEX ai_action_published_uq ON trips.ai_action (trip_id, feature) WHERE status = 'published';

-- Kimlik, plan, isteyen, model, girdi, çıktı ve maliyet değişmez. Durum yalnız ileri gider: taslak → yayımlanmış ya da
-- geri alınmış; yayımlanmış → geri alınmış ya da yerini yenisine bırakmış. Onaylayan ve geri alan api'de aktörün kendi
-- üyeliğidir. Sürüm birer artar; zamanlar veritabanı saatidir.
CREATE FUNCTION trips.ai_action_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF (NEW.id, NEW.trip_id, NEW.feature, NEW.requested_by_member_id, NEW.model_id, NEW.prompt_version, NEW.input_summary,
      NEW.output_text, NEW.facts_digest, NEW.cost_micros, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.trip_id, OLD.feature, OLD.requested_by_member_id, OLD.model_id, OLD.prompt_version,
      OLD.input_summary, OLD.output_text, OLD.facts_digest, OLD.cost_micros, OLD.created_at) THEN
    RAISE EXCEPTION 'ai action content is immutable' USING ERRCODE = '23514', CONSTRAINT = 'ai_action_immutable_ck';
  END IF;
  IF NOT ((OLD.status = 'draft' AND NEW.status IN ('published', 'withdrawn'))
          OR (OLD.status = 'published' AND NEW.status IN ('withdrawn', 'superseded'))) THEN
    RAISE EXCEPTION 'ai action status moves forward only' USING ERRCODE = '23514', CONSTRAINT = 'ai_action_transition_ck';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'ai action version moves by one' USING ERRCODE = '23514', CONSTRAINT = 'ai_action_version_step_ck';
  END IF;
  IF OLD.status = 'published' AND (NEW.approved_by_member_id, NEW.approved_at)
     IS DISTINCT FROM (OLD.approved_by_member_id, OLD.approved_at) THEN
    RAISE EXCEPTION 'ai action approval is final' USING ERRCODE = '23514', CONSTRAINT = 'ai_action_immutable_ck';
  END IF;
  IF NEW.status = 'published' THEN
    NEW.approved_at := now();
    IF current_user = 'app_api' AND NOT NEW.approved_by_member_id = ANY (trips.actor_member_ids()) THEN
      RAISE EXCEPTION 'approver is the actor' USING ERRCODE = '42501', CONSTRAINT = 'ai_action_actor_ck';
    END IF;
  END IF;
  IF NEW.status = 'withdrawn' THEN
    NEW.withdrawn_at := now();
    IF current_user = 'app_api' AND NOT NEW.withdrawn_by_member_id = ANY (trips.actor_member_ids()) THEN
      RAISE EXCEPTION 'withdrawer is the actor' USING ERRCODE = '42501', CONSTRAINT = 'ai_action_actor_ck';
    END IF;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER ai_action_guard BEFORE UPDATE ON trips.ai_action
  FOR EACH ROW EXECUTE FUNCTION trips.ai_action_guard();

ALTER TABLE trips.ai_action ENABLE ROW LEVEL SECURITY;
-- Plandaki her etkin katılımcı (misafir dahil) kaydı görür: AI'nın planda ne yaptığı herkese açık (A-09).
CREATE POLICY ai_action_read ON trips.ai_action FOR SELECT TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[]));
CREATE POLICY ai_action_insert ON trips.ai_action FOR INSERT TO app_api
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_trip_ids())::uuid[])
              AND requested_by_member_id = ANY ((SELECT trips.actor_member_ids())::uuid[])
              AND status = 'draft');
-- Onay ve geri alma yalnız organizatör ve ortak organizatöre (ikinci bariyer; birincisi uygulamadaki rol kapısı).
CREATE POLICY ai_action_update ON trips.ai_action FOR UPDATE TO app_api
  USING (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[]))
  WITH CHECK (trip_id = ANY ((SELECT trips.actor_manager_trip_ids())::uuid[]));

-- migrate:down
DROP TABLE trips.ai_action;
DROP FUNCTION trips.ai_action_guard();
ALTER TABLE identity.app_user DROP COLUMN ai_enabled;
ALTER TABLE trips.trip DROP COLUMN ai_enabled;
