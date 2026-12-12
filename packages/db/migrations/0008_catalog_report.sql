-- migrate:up
-- "Bu bilgi yanlış" bildirimi ve resmi uyarı kuyruğu (PLC-04, ADM-06; 41-data-model §3.2 `catalog.report`).
-- app_api yalnız bildirimi ekler: durum, atama ve çözüm sütunlarına yazamaz, satırı geri okuyamaz.
-- Günlük sınır (PLC-04 AC2, RES-01) iki katmanlı: api'de sayaç (Valkey), burada tetikleyici. Tetikleyici sayaç
-- deposu sıfırlansa da aynı aktörün aynı tesise 24 saatte 3'ten fazla bildirim yazmasını engeller.
INSERT INTO platform.state_transition_rule (entity, from_state, to_state) VALUES
  ('report', 'open', 'in_progress'),
  ('report', 'in_progress', 'resolved'),
  ('report', 'in_progress', 'rejected'),
  -- Kuyrukta doğrudan kapatma (ör. yinelenen bildirim); 41 §4.6 sapma notu.
  ('report', 'open', 'resolved'),
  ('report', 'open', 'rejected');

CREATE TABLE catalog.report (
  id                          uuid        NOT NULL DEFAULT uuidv7(),
  place_id                    uuid        REFERENCES catalog.place (id),
  source                      text        NOT NULL,
  reason                      text        NOT NULL,
  description                 text,
  -- Çapraz şema referansı, FK yok (41 §1.5); hesap silmede NULL yapılır.
  reporter_user_id            uuid,
  reporter_member_id          uuid,
  -- Aktörün anahtarlı özeti (HMAC-SHA256); ham kimlik ya da IP değil.
  reporter_rate_key           bytea,
  priority                    text        NOT NULL,
  status                      text        NOT NULL DEFAULT 'open',
  received_at                 timestamptz NOT NULL DEFAULT now(),
  sla_due_at                  timestamptz,
  official_ref                text,
  official_evidence_media_id  uuid        REFERENCES media.media (id),
  assigned_admin_id           uuid        REFERENCES identity.admin_user (id),
  resolved_by_admin_id        uuid        REFERENCES identity.admin_user (id),
  resolution                  text,
  resolution_note             text,
  resolved_at                 timestamptz,
  created_at                  timestamptz NOT NULL DEFAULT now(),
  updated_at                  timestamptz NOT NULL DEFAULT now(),
  version                     integer     NOT NULL DEFAULT 1,
  CONSTRAINT report_pk PRIMARY KEY (id),
  CONSTRAINT report_source_ck CHECK (source IN ('user', 'guest', 'anonymous', 'official_notice', 'internal')),
  CONSTRAINT report_reason_ck CHECK (reason IN ('price', 'closed', 'license', 'contact', 'photo', 'other', 'official')),
  -- `official` nedeni yalnız resmi uyarıda; kullanıcı resmi uyarı gibi görünen bildirim açamaz.
  CONSTRAINT report_official_reason_ck CHECK ((reason = 'official') = (source = 'official_notice')),
  -- Kullanıcı bildirimi bir tesise bağlıdır; resmi uyarı eşleştirilene kadar tesissiz kalabilir.
  CONSTRAINT report_place_ck CHECK (place_id IS NOT NULL OR source = 'official_notice'),
  -- Düz metin: satır sonu ve sekme dışında denetim karakteri yok (INP-01; CR uygulamada LF'ye çevrilir).
  CONSTRAINT report_description_ck CHECK (
    description IS NULL OR (char_length(description) BETWEEN 1 AND 1000
      AND description !~ '[\u0001-\u0008\u000B-\u001F\u007F‪-‮⁦-⁩]')),
  -- Aktör alanları kaynağa uyar; silmede NULL'a çekilebildikleri için zorunlu tutulmaz.
  CONSTRAINT report_reporter_ck CHECK (CASE source
    WHEN 'user' THEN reporter_member_id IS NULL
    WHEN 'guest' THEN reporter_user_id IS NULL
    WHEN 'anonymous' THEN reporter_user_id IS NULL AND reporter_member_id IS NULL
    ELSE reporter_user_id IS NULL AND reporter_member_id IS NULL AND reporter_rate_key IS NULL END),
  CONSTRAINT report_rate_key_ck CHECK (reporter_rate_key IS NULL OR octet_length(reporter_rate_key) = 32),
  CONSTRAINT report_priority_ck CHECK (priority IN ('p0', 'p1', 'p2')),
  -- PLC-04 AC2: belge nedenli bildirim yüksek öncelikli.
  CONSTRAINT report_license_priority_ck CHECK (reason <> 'license' OR priority IN ('p0', 'p1')),
  CONSTRAINT report_status_ck CHECK (status IN ('open', 'in_progress', 'resolved', 'rejected')),
  -- ADM-06 AC3: resmi uyarı p0, alındı + 24 saat SLA ve yazı referansıyla.
  CONSTRAINT report_official_ck CHECK (
    source <> 'official_notice' OR (priority = 'p0' AND sla_due_at IS NOT NULL AND official_ref IS NOT NULL)),
  CONSTRAINT report_official_ref_ck CHECK (official_ref IS NULL OR char_length(official_ref) BETWEEN 1 AND 120),
  CONSTRAINT report_resolution_ck CHECK (
    resolution IS NULL OR resolution IN ('content_removed', 'data_corrected', 'no_action', 'duplicate')),
  CONSTRAINT report_resolution_note_ck CHECK (resolution_note IS NULL OR char_length(resolution_note) BETWEEN 1 AND 1000),
  -- Kapalı bildirimde çözüm, çözen admin ve zaman var; açık bildirimde yok.
  CONSTRAINT report_closed_ck CHECK (
    (status IN ('resolved', 'rejected')) = (resolved_at IS NOT NULL AND resolved_by_admin_id IS NOT NULL AND resolution IS NOT NULL)),
  CONSTRAINT report_version_ck CHECK (version >= 1)
);
CREATE INDEX report_queue_idx ON catalog.report (priority, sla_due_at) WHERE status IN ('open', 'in_progress');
CREATE INDEX report_place_idx ON catalog.report (place_id, received_at DESC);
CREATE INDEX report_rate_idx ON catalog.report (reporter_rate_key, place_id, received_at) WHERE reporter_rate_key IS NOT NULL;

CREATE TRIGGER report_transition_trg BEFORE INSERT OR UPDATE OF status ON catalog.report
  FOR EACH ROW EXECUTE FUNCTION platform.enforce_transition('report', 'status', 'open');

-- Günlük sınırın kalıcı katmanı. Aynı aktör + tesis için danışma kilidi eşzamanlı eklemeleri sıraya koyar;
-- kilit alındıktan sonraki sayım önceki transaction'ın satırını görür. Sınır kayan 24 saat.
-- Sahip (migrator) yetkisiyle çalışır: app_api tabloyu okuyamadığı hâlde sayım yapılabilir.
CREATE FUNCTION catalog.enforce_report_daily_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.reporter_rate_key IS NULL OR NEW.place_id IS NULL THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(encode(NEW.reporter_rate_key, 'hex') || NEW.place_id::text, 0));
  IF (SELECT count(*) FROM catalog.report r
       WHERE r.reporter_rate_key = NEW.reporter_rate_key AND r.place_id = NEW.place_id
         AND r.received_at > now() - interval '24 hours') >= 3 THEN
    RAISE EXCEPTION 'report daily limit reached'
      USING ERRCODE = '23514', CONSTRAINT = 'report_daily_limit_ck';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION catalog.enforce_report_daily_limit() FROM PUBLIC;
CREATE TRIGGER report_daily_limit_trg BEFORE INSERT ON catalog.report
  FOR EACH ROW EXECUTE FUNCTION catalog.enforce_report_daily_limit();

-- migrate:down
DROP TABLE catalog.report;
DROP FUNCTION catalog.enforce_report_daily_limit();
DELETE FROM platform.state_transition_rule WHERE entity = 'report';
