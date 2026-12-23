-- migrate:up
-- Kuyruk durumu okunamadığında nabız (ADM-10, A-14; 23.12.2026). 0063 `record_job_snapshot` dizi olmayan girdiyi
-- reddediyordu; worker Valkey'e ulaşamadığında ne nabız yazabiliyordu ne de panel nedenini görebiliyordu. Boş dizi
-- göndermek de olmaz: bütün kuyruk satırlarını siler. Artık `p_queues` NULL ise yalnız nabız yazılır (hazır değil);
-- kuyruk satırları son okunan anla (`captured_at`) kalır, panel eskidiğini gösterir (EXC-01). Yetkiler değişmez.
CREATE OR REPLACE FUNCTION platform.record_job_snapshot(p_instance uuid, p_uptime_seconds integer, p_ready boolean, p_queues jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_queues IS NOT NULL AND (jsonb_typeof(p_queues) <> 'array' OR jsonb_array_length(p_queues) NOT BETWEEN 1 AND 100) THEN
    RAISE EXCEPTION 'invalid job snapshot' USING ERRCODE = '22023';
  END IF;
  -- Durumu okunamayan worker hazır sayılamaz.
  IF p_queues IS NULL AND p_ready IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'invalid job snapshot' USING ERRCODE = '22023';
  END IF;
  PERFORM platform.record_heartbeat_0063('worker', p_instance, p_uptime_seconds, p_ready);
  IF p_queues IS NULL THEN
    RETURN;
  END IF;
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

-- migrate:down
CREATE OR REPLACE FUNCTION platform.record_job_snapshot(p_instance uuid, p_uptime_seconds integer, p_ready boolean, p_queues jsonb)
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
  DELETE FROM platform.queue_state
   WHERE queue NOT IN (SELECT q->>'queue' FROM jsonb_array_elements(p_queues) AS q WHERE q->>'queue' IS NOT NULL);
END
$$;
