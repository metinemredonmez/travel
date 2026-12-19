-- 0058 geri alındıktan sonra (0057 durumu): 0057 adım fonksiyonu yeniden `retention_step` adını taşır ve worker onu
-- doğrudan çağırır (D6-05, AZ-02). Yetki yalnız bu dönüşte verilir; PUBLIC ve api'ye açılmaz.
GRANT EXECUTE ON FUNCTION platform.retention_step(text, integer) TO app_worker;
