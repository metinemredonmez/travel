-- 0075 geri alındıktan sonraki yetki farkı: `outbound.v_published_link` sütunu değiştiği için yeniden kurulur ve yeni nesne
-- yetkisiz doğar. app_api'nin okuma yetkisi geri verilir (yalnız okuma; temel tablolar kapalı kalır).
GRANT SELECT ON outbound.v_published_link TO app_api;
