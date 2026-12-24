-- 0077 geri alındıktan sonraki yetki farkı: `outbound.v_admin_link` sütunu kalktığı için yeniden kurulur ve yeni nesne yetkisiz
-- doğar. app_admin'in okuma yetkisi geri verilir (yalnız okuma).
GRANT SELECT ON outbound.v_admin_link TO app_admin;
