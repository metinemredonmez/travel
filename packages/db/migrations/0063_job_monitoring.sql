-- migrate:up
-- Arka plan işleri ve sistem durumu (ADM-10 parça 1, A-14; 20.12.2026). EKSIKLER G-07 ve karar 10 (a): iş geçmişi
-- veritabanında, 30 gün. Kuyruk erişimi kararı (20.12.2026, sahip): panel kuyruklara (Valkey) bağlanmaz; worker durumu
-- veritabanına yazar, panelin komutunu veritabanından alıp uygular.
-- Kontroller: AZ-05, SES-02, BUS-01, BUS-02, LOG-01, LOG-02, DAT-01, RES-01.
--
-- 1. `platform.job_run`: her iş denemesinin sonucu (worker yazar). Yalnız kuyruk, iş kimliği, deneme, sonuç, hata kodu
--    ve süre; iş verisi ve hata metni yazılmaz (LOG-02). Başlangıç anı veritabanı saatinden (now() - süre) hesaplanır:
--    worker ile veritabanı saati arasındaki fark satırı reddettirmez. Saklama 30 gün (saatlik saklama adımı `job_run`).
-- 2. `platform.queue_state`: worker'ın yarım dakikada bir yazdığı kuyruk sayıları, duraklatma durumu, zamanlayıcı sayısı
--    ve sıradaki zamanlanmış çalışma. Anlık görüntü koddaki kuyruk listesinin tamamıdır: listede olmayan satır silinir.
-- 3. `platform.service_heartbeat`: api ve worker kopyalarının nabzı (hazır mı, son görülme). Bir günden eski kopya
--    satırı nabız yazılırken silinir. AI servisi bu parçada yok (sonraki parça; EKSIKLER G-07).
-- 4. `platform.job_command`: panelden duraklat, sürdür, şimdi çalıştır, ölü işleri yeniden dene, tek işi yeniden dene.
--    Komut yalnız migrator sahipli fonksiyonla açılır: aktör admin oturumundan çözülür, son 5 dakikada yeniden doğrulama
--    gerekir (0062 `admin_actor_from_session`), denetim kaydı aynı transaction'da yazılır (LOG-01). Aynı kuyruk ve tür
--    için tek açık komut. Worker komutu `FOR UPDATE SKIP LOCKED` ile alır (tek kopya uygular), sonucu yazar. 10 dakikada
--    alınmayan komut `expired`, 5 dakikadır sonuçlanmayan `failed` (`worker_lost`) olur. Komut satırı silinmez;
--    kimliği ve içeriği değişmez, durum yalnız ileri gider.
-- 5. Saklama adımı `job_run` (30 gün): 0060 adım fonksiyonu yeni adla iç çağrı olur (0060 ile aynı kalıp).
--
-- Hata dili (uygulama problem koduna çevirir, apps/api/src/modules/backoffice/system.controller.ts): 42501 (`not-admin`,
-- `reauth-required`), 55000 (`invalid-state:<neden>`), P0002 (bulunamadı), 22023 (geçersiz girdi).

-- 1. İş geçmişi.
CREATE TABLE platform.job_run (
  id          uuid        NOT NULL DEFAULT uuidv7(),
  queue       text        NOT NULL,
  job_id      text        NOT NULL,
  trigger     text        NOT NULL,
  attempt     integer     NOT NULL,
  outcome     text        NOT NULL,
  error_code  text,
  started_at  timestamptz NOT NULL,
  finished_at timestamptz NOT NULL DEFAULT now(),
  duration_ms integer     NOT NULL,
  CONSTRAINT job_run_pk PRIMARY KEY (id),
  CONSTRAINT job_run_queue_ck CHECK (queue ~ '^[a-z][a-z0-9-]{1,39}$'),
  CONSTRAINT job_run_job_id_ck CHECK (job_id ~ '^[A-Za-z0-9_.:-]{1,200}$'),
  CONSTRAINT job_run_trigger_ck CHECK (trigger IN ('schedule', 'event', 'manual')),
  CONSTRAINT job_run_attempt_ck CHECK (attempt BETWEEN 1 AND 100),
  -- retry: deneme başarısız, yeniden denenecek; dead: son deneme de başarısız ya da kalıcı hata (ölü iş, 7 gün kuyrukta).
  CONSTRAINT job_run_outcome_ck CHECK (outcome IN ('ok', 'retry', 'dead')),
  CONSTRAINT job_run_error_ck CHECK ((outcome = 'ok') = (error_code IS NULL)
    AND (error_code IS NULL OR error_code ~ '^[A-Za-z0-9_.:-]{1,80}$')),
  CONSTRAINT job_run_duration_ck CHECK (duration_ms BETWEEN 0 AND 86400000),
  CONSTRAINT job_run_time_ck CHECK (finished_at >= started_at)
);
CREATE INDEX job_run_list_idx ON platform.job_run (finished_at DESC, id DESC);
CREATE INDEX job_run_queue_idx ON platform.job_run (queue, finished_at DESC, id DESC);

CREATE FUNCTION platform.record_job_run(p_queue text, p_job_id text, p_trigger text, p_attempt integer, p_outcome text,
  p_error_code text, p_duration_ms integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_duration_ms IS NULL OR p_duration_ms < 0 OR p_duration_ms > 86400000 THEN
    RAISE EXCEPTION 'invalid job run' USING ERRCODE = '22023';
  END IF;
  INSERT INTO platform.job_run (queue, job_id, trigger, attempt, outcome, error_code, started_at, finished_at, duration_ms)
  VALUES (p_queue, p_job_id, p_trigger, p_attempt, p_outcome, p_error_code,
          now() - make_interval(secs => p_duration_ms / 1000.0), now(), p_duration_ms);
END
$$;
REVOKE ALL ON FUNCTION platform.record_job_run(text, text, text, integer, text, text, integer) FROM PUBLIC;

-- 2. Kuyruk anlık görüntüsü.
CREATE TABLE platform.queue_state (
  queue        text        NOT NULL,
  waiting      integer     NOT NULL,
  active       integer     NOT NULL,
  delayed      integer     NOT NULL,
  failed       integer     NOT NULL,
  paused       boolean     NOT NULL,
  schedulers   integer     NOT NULL,
  next_run_at  timestamptz,
  has_consumer boolean     NOT NULL,
  captured_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT queue_state_pk PRIMARY KEY (queue),
  CONSTRAINT queue_state_queue_ck CHECK (queue ~ '^[a-z][a-z0-9-]{1,39}$'),
  CONSTRAINT queue_state_counts_ck CHECK (waiting >= 0 AND active >= 0 AND delayed >= 0 AND failed >= 0 AND schedulers >= 0)
);

-- 3. Servis nabzı.
CREATE TABLE platform.service_heartbeat (
  instance_id  uuid        NOT NULL,
  service      text        NOT NULL,
  started_at   timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  ready        boolean     NOT NULL,
  CONSTRAINT service_heartbeat_pk PRIMARY KEY (instance_id),
  CONSTRAINT service_heartbeat_service_ck CHECK (service IN ('api', 'worker')),
  CONSTRAINT service_heartbeat_time_ck CHECK (last_seen_at >= started_at)
);

-- Nabız: başlangıç anı veritabanı saatinden (now() - çalışma süresi). Kopya kimliği başka servise geçemez.
CREATE FUNCTION platform.record_heartbeat_0063(p_service text, p_instance uuid, p_uptime_seconds integer, p_ready boolean)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_instance IS NULL OR p_ready IS NULL OR p_uptime_seconds IS NULL OR p_uptime_seconds < 0
     OR p_uptime_seconds > 31536000 THEN
    RAISE EXCEPTION 'invalid heartbeat' USING ERRCODE = '22023';
  END IF;
  INSERT INTO platform.service_heartbeat AS h (instance_id, service, started_at, last_seen_at, ready)
  VALUES (p_instance, p_service, now() - make_interval(secs => p_uptime_seconds), now(), p_ready)
  ON CONFLICT (instance_id) DO UPDATE SET last_seen_at = now(), ready = excluded.ready
    WHERE h.service = excluded.service;
  DELETE FROM platform.service_heartbeat WHERE last_seen_at < now() - interval '1 day';
END
$$;
REVOKE ALL ON FUNCTION platform.record_heartbeat_0063(text, uuid, integer, boolean) FROM PUBLIC;

-- api nabzı: yalnız `api` servisi adına (app_api yalnız bunu çağırır).
CREATE FUNCTION platform.record_api_heartbeat(p_instance uuid, p_uptime_seconds integer, p_ready boolean) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT platform.record_heartbeat_0063('api', p_instance, p_uptime_seconds, p_ready)
$$;
REVOKE ALL ON FUNCTION platform.record_api_heartbeat(uuid, integer, boolean) FROM PUBLIC;

-- worker: kendi nabzı ve bütün kuyrukların anlık görüntüsü tek çağrıda. `p_queues` dizi: kuyruk başına bir nesne.
CREATE FUNCTION platform.record_job_snapshot(p_instance uuid, p_uptime_seconds integer, p_ready boolean, p_queues jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_queues IS NULL OR jsonb_typeof(p_queues) <> 'array' OR jsonb_array_length(p_queues) > 100 THEN
    RAISE EXCEPTION 'invalid job snapshot' USING ERRCODE = '22023';
  END IF;
  PERFORM platform.record_heartbeat_0063('worker', p_instance, p_uptime_seconds, p_ready);
  INSERT INTO platform.queue_state AS s (queue, waiting, active, delayed, failed, paused, schedulers, next_run_at, has_consumer,
                                         captured_at)
  SELECT q.queue, q.waiting, q.active, q.delayed, q.failed, q.paused, q.schedulers,
         CASE WHEN q."nextRunAt" IS NULL THEN NULL ELSE to_timestamp(q."nextRunAt" / 1000.0) END, q."hasConsumer", now()
    FROM jsonb_to_recordset(p_queues) AS q(queue text, waiting integer, active integer, delayed integer, failed integer,
                                           paused boolean, schedulers integer, "nextRunAt" bigint, "hasConsumer" boolean)
  ON CONFLICT (queue) DO UPDATE SET waiting = excluded.waiting, active = excluded.active, delayed = excluded.delayed,
    failed = excluded.failed, paused = excluded.paused, schedulers = excluded.schedulers, next_run_at = excluded.next_run_at,
    has_consumer = excluded.has_consumer, captured_at = excluded.captured_at;
  -- Koddan çıkan kuyruk panelde kalmaz.
  DELETE FROM platform.queue_state
   WHERE queue NOT IN (SELECT q->>'queue' FROM jsonb_array_elements(p_queues) AS q WHERE q->>'queue' IS NOT NULL);
END
$$;
REVOKE ALL ON FUNCTION platform.record_job_snapshot(uuid, integer, boolean, jsonb) FROM PUBLIC;

-- 4. Panel komutları.
CREATE TABLE platform.job_command (
  id                    uuid        NOT NULL DEFAULT uuidv7(),
  queue                 text        NOT NULL,
  kind                  text        NOT NULL,
  job_run_id            uuid,
  job_id                text,
  reason                text        NOT NULL,
  status                text        NOT NULL DEFAULT 'pending',
  requested_by_admin_id uuid        NOT NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  claimed_at            timestamptz,
  finished_at           timestamptz,
  result_code           text,
  affected              integer,
  CONSTRAINT job_command_pk PRIMARY KEY (id),
  -- İş geçmişi 30 günde silinir, komut kalır: `job_run_id` bilerek yabancı anahtar değil.
  CONSTRAINT job_command_requester_fk FOREIGN KEY (requested_by_admin_id) REFERENCES identity.admin_user (id),
  CONSTRAINT job_command_queue_ck CHECK (queue ~ '^[a-z][a-z0-9-]{1,39}$'),
  CONSTRAINT job_command_kind_ck CHECK (kind IN ('pause', 'resume', 'run_now', 'retry_failed', 'retry_job')),
  CONSTRAINT job_command_job_ck CHECK ((kind = 'retry_job') = (job_run_id IS NOT NULL)
    AND (job_run_id IS NULL) = (job_id IS NULL) AND (job_id IS NULL OR job_id ~ '^[A-Za-z0-9_.:-]{1,200}$')),
  CONSTRAINT job_command_status_ck CHECK (status IN ('pending', 'running', 'done', 'failed', 'expired')),
  CONSTRAINT job_command_reason_ck CHECK (char_length(reason) BETWEEN 10 AND 500),
  CONSTRAINT job_command_result_ck CHECK (result_code IS NULL OR result_code ~ '^[a-z0-9_]{1,40}$'),
  CONSTRAINT job_command_affected_ck CHECK (affected IS NULL OR affected >= 0),
  CONSTRAINT job_command_state_ck CHECK (
    (status = 'pending' AND claimed_at IS NULL AND finished_at IS NULL AND result_code IS NULL)
    OR (status = 'running' AND claimed_at IS NOT NULL AND finished_at IS NULL AND result_code IS NULL)
    OR (status IN ('done', 'failed') AND claimed_at IS NOT NULL AND finished_at IS NOT NULL AND result_code IS NOT NULL)
    OR (status = 'expired' AND finished_at IS NOT NULL AND result_code IS NOT NULL))
);
-- Aynı kuyruk, tür ve iş için tek açık komut.
CREATE UNIQUE INDEX job_command_open_uq ON platform.job_command (queue, kind, coalesce(job_id, ''))
  WHERE status IN ('pending', 'running');
CREATE INDEX job_command_list_idx ON platform.job_command (created_at DESC, id DESC);
CREATE INDEX job_command_open_idx ON platform.job_command (created_at) WHERE status IN ('pending', 'running');
CREATE INDEX job_command_requester_idx ON platform.job_command (requested_by_admin_id);

-- Komut silinmez; kimlik ve içerik değişmez; durum yalnız ileri gider.
-- geri-alinamaz: yok; aşağıdaki DELETE/TRUNCATE sözcükleri yalnız bu işlemleri ENGELLEYEN tetikleyicide geçer, veri silinmez (migrations kapısı sözcüğü yakalar).
CREATE FUNCTION platform.job_command_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
    RAISE EXCEPTION 'job commands are permanent' USING ERRCODE = '55000';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.queue IS DISTINCT FROM OLD.queue OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.job_run_id IS DISTINCT FROM OLD.job_run_id OR NEW.job_id IS DISTINCT FROM OLD.job_id
     OR NEW.reason IS DISTINCT FROM OLD.reason OR NEW.requested_by_admin_id IS DISTINCT FROM OLD.requested_by_admin_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'job command is immutable' USING ERRCODE = '55000';
  END IF;
  IF NOT ((OLD.status = 'pending' AND NEW.status IN ('running', 'expired'))
          OR (OLD.status = 'running' AND NEW.status IN ('done', 'failed'))) THEN
    RAISE EXCEPTION 'job command status cannot move from % to %', OLD.status, NEW.status USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER job_command_guard BEFORE UPDATE OR DELETE ON platform.job_command
  FOR EACH ROW EXECUTE FUNCTION platform.job_command_guard();
CREATE TRIGGER job_command_no_truncate BEFORE TRUNCATE ON platform.job_command
  FOR EACH STATEMENT EXECUTE FUNCTION platform.job_command_guard();

-- Süresi geçen komutlar (ilk dokunuşta; ayrı iş gerekmez): alınmayan 10 dakikada, sonuçlanmayan 5 dakikada.
CREATE FUNCTION platform.job_commands_expire() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  a integer;
  b integer;
BEGIN
  UPDATE platform.job_command SET status = 'expired', finished_at = now(), result_code = 'not_claimed'
   WHERE status = 'pending' AND created_at < now() - interval '10 minutes';
  GET DIAGNOSTICS a = ROW_COUNT;
  UPDATE platform.job_command SET status = 'failed', finished_at = now(), result_code = 'worker_lost'
   WHERE status = 'running' AND claimed_at < now() - interval '5 minutes';
  GET DIAGNOSTICS b = ROW_COUNT;
  RETURN a + b;
END
$$;
REVOKE ALL ON FUNCTION platform.job_commands_expire() FROM PUBLIC;

-- Komut aç (x-requires-reauth). Kuyruk worker'ın bildirdiği listede olmalı; tek iş yeniden denemesi yalnız ölü iş için.
CREATE FUNCTION platform.admin_job_command(p_session_id uuid, p_queue text, p_kind text, p_job_run uuid, p_reason text,
  p_request_id text, p_peer_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_actor uuid := identity.admin_actor_from_session(p_session_id, true);
  r platform.job_run%ROWTYPE;
  v_job text;
  v_id uuid;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('pause', 'resume', 'run_now', 'retry_failed', 'retry_job')
     OR (p_kind = 'retry_job') <> (p_job_run IS NOT NULL) THEN
    RAISE EXCEPTION 'invalid job command' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM platform.queue_state WHERE queue = p_queue) THEN
    RAISE EXCEPTION 'queue not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_kind = 'retry_job' THEN
    SELECT * INTO r FROM platform.job_run WHERE id = p_job_run AND queue = p_queue;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'job run not found' USING ERRCODE = 'P0002';
    END IF;
    IF r.outcome <> 'dead' THEN
      RAISE EXCEPTION 'invalid-state:run_not_dead' USING ERRCODE = '55000';
    END IF;
    -- Ölü iş kuyrukta 7 gün tutulur (40 §12.3 madde 5); daha eskisi artık yeniden denenemez.
    IF r.finished_at < now() - interval '7 days' THEN
      RAISE EXCEPTION 'invalid-state:run_too_old' USING ERRCODE = '55000';
    END IF;
    v_job := r.job_id;
  END IF;
  PERFORM platform.job_commands_expire();
  IF EXISTS (SELECT 1 FROM platform.job_command
              WHERE queue = p_queue AND kind = p_kind AND coalesce(job_id, '') = coalesce(v_job, '')
                AND status IN ('pending', 'running')) THEN
    RAISE EXCEPTION 'invalid-state:command_pending' USING ERRCODE = '55000';
  END IF;
  INSERT INTO platform.job_command (queue, kind, job_run_id, job_id, reason, requested_by_admin_id)
  VALUES (p_queue, p_kind, p_job_run, v_job, p_reason, v_actor)
  RETURNING id INTO v_id;
  PERFORM identity.admin_audit(v_actor, 'admin.job.' || p_kind, 'job_command', v_id, 'success', p_reason, NULL,
    jsonb_build_object('queue', p_queue, 'kind', p_kind, 'jobRunId', p_job_run), p_request_id, p_peer_ip);
  RETURN v_id;
END
$$;
REVOKE ALL ON FUNCTION platform.admin_job_command(uuid, text, text, uuid, text, text, inet) FROM PUBLIC;

-- Worker: en eski bekleyen komutu alır (birden çok kopyada tek kopya alır).
CREATE FUNCTION platform.claim_job_command() RETURNS TABLE (id uuid, queue text, kind text, job_id text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  PERFORM platform.job_commands_expire();
  RETURN QUERY
  UPDATE platform.job_command c SET status = 'running', claimed_at = now()
   WHERE c.id = (SELECT x.id FROM platform.job_command x WHERE x.status = 'pending'
                  ORDER BY x.created_at, x.id LIMIT 1 FOR UPDATE SKIP LOCKED)
  RETURNING c.id, c.queue, c.kind, c.job_id;
END
$$;
REVOKE ALL ON FUNCTION platform.claim_job_command() FROM PUBLIC;

-- Worker: sonucu yazar. Yalnız süren komut sonuçlanır (tetikleyici); sonuç kodu sabit kümeden (uygulama).
CREATE FUNCTION platform.finish_job_command(p_id uuid, p_ok boolean, p_result text, p_affected integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE platform.job_command
     SET status = CASE WHEN p_ok THEN 'done' ELSE 'failed' END, finished_at = now(), result_code = p_result,
         affected = p_affected
   WHERE id = p_id AND status = 'running';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'job command is not running' USING ERRCODE = '55000';
  END IF;
END
$$;
REVOKE ALL ON FUNCTION platform.finish_job_command(uuid, boolean, text, integer) FROM PUBLIC;

-- 5. Saklama: 0060 adım fonksiyonu yeni adla iç çağrı olur.
ALTER FUNCTION platform.retention_step(text, integer) RENAME TO retention_step_0060;
REVOKE ALL ON FUNCTION platform.retention_step_0060(text, integer) FROM PUBLIC, app_worker;

CREATE FUNCTION platform.retention_step(p_step text, p_batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog SET lock_timeout = '5s' AS $$
DECLARE
  n integer;
BEGIN
  IF p_step = 'job_run' AND (p_batch IS NULL OR p_batch < 1 OR p_batch > 5000) THEN
    RAISE EXCEPTION 'batch must be between 1 and 5000' USING ERRCODE = '22023';
  END IF;
  CASE p_step
    -- İş geçmişi 30 gün (EKSIKLER karar 10 a).
    WHEN 'job_run' THEN
      DELETE FROM platform.job_run r
       WHERE r.id IN (SELECT x.id FROM platform.job_run x
                       WHERE x.finished_at < now() - interval '30 days'
                       ORDER BY x.finished_at LIMIT p_batch FOR UPDATE SKIP LOCKED);
      GET DIAGNOSTICS n = ROW_COUNT;
    ELSE
      n := platform.retention_step_0060(p_step, p_batch);
  END CASE;
  RETURN n;
END
$$;
REVOKE ALL ON FUNCTION platform.retention_step(text, integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION platform.retention_steps() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY[
    'otp_challenge', 'oidc_attempt', 'device_link_code', 'ledger_export', 'session', 'refresh_token_family',
    'data_export_request', 'waitlist_invited', 'notification', 'email_outbox_address', 'email_outbox_row',
    'idempotency_key', 'outbox', 'processed_event', 'travel_time_cache', 'ai_budget_counter',
    'outbound_click_anonymize', 'partitions', 'marketing_unsubscribe_token',
    'admin_oidc_attempt', 'admin_session', 'job_run']::text[]
$$;

-- migrate:down
CREATE OR REPLACE FUNCTION platform.retention_steps() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY[
    'otp_challenge', 'oidc_attempt', 'device_link_code', 'ledger_export', 'session', 'refresh_token_family',
    'data_export_request', 'waitlist_invited', 'notification', 'email_outbox_address', 'email_outbox_row',
    'idempotency_key', 'outbox', 'processed_event', 'travel_time_cache', 'ai_budget_counter',
    'outbound_click_anonymize', 'partitions', 'marketing_unsubscribe_token',
    'admin_oidc_attempt', 'admin_session']::text[]
$$;

DROP FUNCTION platform.retention_step(text, integer);
ALTER FUNCTION platform.retention_step_0060(text, integer) RENAME TO retention_step;
-- 0062 durumunda worker bu fonksiyonu çağırır (grants.sql geri almadan sonra çalışmaz).
GRANT EXECUTE ON FUNCTION platform.retention_step(text, integer) TO app_worker;

DROP FUNCTION platform.finish_job_command(uuid, boolean, text, integer);
DROP FUNCTION platform.claim_job_command();
DROP FUNCTION platform.admin_job_command(uuid, text, text, uuid, text, text, inet);
DROP FUNCTION platform.job_commands_expire();
DROP TRIGGER job_command_no_truncate ON platform.job_command;
DROP TRIGGER job_command_guard ON platform.job_command;
DROP FUNCTION platform.job_command_guard();
DROP TABLE platform.job_command;
DROP FUNCTION platform.record_job_snapshot(uuid, integer, boolean, jsonb);
DROP FUNCTION platform.record_api_heartbeat(uuid, integer, boolean);
DROP FUNCTION platform.record_heartbeat_0063(text, uuid, integer, boolean);
DROP TABLE platform.service_heartbeat;
DROP TABLE platform.queue_state;
DROP FUNCTION platform.record_job_run(text, text, text, integer, text, text, integer);
DROP TABLE platform.job_run;
