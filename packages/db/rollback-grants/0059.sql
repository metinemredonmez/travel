-- 0059 geri alındıktan sonra (0058 durumu): 0057 adım fonksiyonu yalnız 0058'in sarmalayıcısından çağrılır (D6-05, AZ-02).
-- 0059'un down bölümü bu fonksiyona worker yetkisi verir (0058'in geri alması için); 0058'de durulursa o yetki kalmaz.
REVOKE EXECUTE ON FUNCTION platform.retention_step_0057(text, integer) FROM app_worker;
