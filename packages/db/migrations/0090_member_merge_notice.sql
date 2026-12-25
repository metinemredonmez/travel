-- Birleştirme önerisi bildirimi (NOT-01; ACC-04 AC2; 41 §10.4 Aşama A). Türü 0036'da vardı ama üretilmiyordu: onaylayacak kişi
-- öneriyi yalnız organizatörden öğrenebiliyordu.

-- migrate:up
-- Alıcılar gönderim anında: önerinin kaynağı ve hedefi, öneren hariç (öneren onaylayamaz). Öneri sonuçlandıysa, süresi
-- dolduysa, üyelerden biri ayrıldıysa ya da plan silindiyse boş döner (BUS-05).
CREATE FUNCTION trips.notice_merge(p_request uuid)
RETURNS TABLE (member_id uuid, user_id uuid, trip_title text, trip_id uuid, source_name text, target_name text, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT m.id, m.user_id, t.title, t.id, s.display_name, g.display_name, r.expires_at
    FROM trips.member_merge_request r
    JOIN trips.trip t ON t.id = r.trip_id AND t.deleted_at IS NULL
    JOIN trips.trip_member s ON s.id = r.source_member_id AND s.removed_at IS NULL
    JOIN trips.trip_member g ON g.id = r.target_member_id AND g.removed_at IS NULL
    JOIN trips.trip_member m ON m.id IN (s.id, g.id) AND m.id IS DISTINCT FROM r.proposed_by_member_id
   WHERE r.id = p_request AND r.method = 'organizer_proposal' AND r.status = 'pending' AND r.expires_at > now()
   ORDER BY m.id;
$$;
REVOKE ALL ON FUNCTION trips.notice_merge(uuid) FROM PUBLIC;

-- migrate:down
DELETE FROM notifications.notification WHERE type = 'member_merge_requested';
DELETE FROM platform.outbox WHERE event_type = 'member.merge_requested';
DROP FUNCTION trips.notice_merge(uuid);
