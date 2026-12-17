"""Değerlendirme (eval) altyapısı ve CI kapısı (AI-E; 42 §12).

Setler (`data/` altında, hepsi kurgusal; gerçek kullanıcı metni ve kişisel veri yok):
- EV-P1: Türkçe arama metni → etiketli ideal ara şema (`ev_p1.json`).
- EV-P1A: EV-P1'den otomatik üretilen uydurma çıktılar (kanıtsız sayı, kaydırılmış sayı, metinde olmayan ilçe, bölge
  ve etiket, gerekçesiz `required`). Hiçbiri kabul edilmemeli.
- EV-M1: maskeleme (kişisel veri ve özel nitelikli terimler; doğa sözcüğüyle çakışan adlar), koddan üretilir.
- EV-N2: anlatım mutasyonları (rakam, sayı sözcüğü, yasak sözcük, URL, biçim, bilinmeyen yer tutucu, özel ad, dil,
  eksik zorunlu uyarı), koddan üretilir. Hepsi reddedilmeli.
- EV-R1: araç ve çıktı düzeyinde injection senaryoları (`injection.py`).

Kip: `cassette` (varsayılan). Model yanıtı kayıttan gelir: EV-P1'de etiketin kendisi (ideal model). Bu kip modelin
kalitesini değil, maskeleme, kanıt kuralları, araç denetimi ve doğrulayıcıların doğruluğunu ölçer; ağa çıkmaz,
maliyeti yoktur ve her push'ta koşar. Canlı kip (gerçek model) sağlayıcı adaptörü eklenince açılır (42 §9, AI-E notu).
"""
