// Maskeleme sözlükleri (42 §8; İL-10, PRD AI-01 AC3–AC4). İmzalı referans paketiyle ai servisine gider; ai metni
// LLM'den önce bu listelerle maskeler. Kişisel veri değil: yaygın adlar ve genel terimler.
// - names: doğada ya da günlük dilde başka anlamı olmayan yaygın adlar; büyük/küçük harf fark etmeksizin maskelenir.
// - ambiguousNames: aynı zamanda sözcük olan adlar ("deniz kenarı", "Eylül'de"); yalnız büyük harf ve güçlü bağlamda
//   ("Deniz'le", "Deniz ile", "arkadaşım Deniz") maskelenir. Yer adıyla çakışan ad yalnız akrabalık/hitap bağlamında.
// - health: sağlık verisi (KVKK md. 6) → `[SAĞLIK]`; `sensitiveOmitted` döner, hiçbir filtreye uygulanmaz (AI-01 AC3).
// - special: din, mezhep, etnik köken, cinsel hayat, ceza, sendika (KVKK md. 6) → `[ÖZEL]`.
// Terimler ek alabilir ("astımlı", "oruçluyum"); kök başka sözcüğün başı olan terimler bilerek yok ("rum" → Rumeli,
// "trans" → transfer, "ilaç" → "ilaç gibi hava"). Liste değişince `version` artar; ai yanıtı `maskingVersion` taşır.
// Hedefler ve ölçüm: 42 §12 (ad yakalama ≥ %90, doğa sözcüğü yanlış maskeleme ≤ %5); eval AI-E'de.

export const MASKING_DICTIONARIES = {
  version: 1,
  names: [
    'Abdullah', 'Ahmet', 'Ali', 'Alperen', 'Arda', 'Atakan', 'Batuhan', 'Berk', 'Burak', 'Bülent', 'Caner', 'Cem',
    'Cengiz', 'Efe', 'Emir', 'Emre', 'Enes', 'Engin', 'Ercan', 'Erdem', 'Erkan', 'Eymen', 'Fatih', 'Furkan', 'Gökhan',
    'Görkem', 'Hakan', 'Halil', 'Hasan', 'Hüseyin', 'İbrahim', 'İsmail', 'Kaan', 'Kadir', 'Kemal', 'Kerem', 'Kerim',
    'Koray', 'Levent', 'Mahmut', 'Mehmet', 'Melih', 'Mert', 'Metin', 'Murat', 'Mustafa', 'Necati', 'Nihat', 'Oğuz',
    'Onur', 'Orhan', 'Osman', 'Ozan', 'Ömer', 'Ramazan', 'Recep', 'Rıza', 'Sadık', 'Salih', 'Selim', 'Serdar',
    'Serkan', 'Sinan', 'Süleyman', 'Şükrü', 'Tarık', 'Taylan', 'Tayfun', 'Tolga', 'Tuncay', 'Ufuk', 'Uğur', 'Veli',
    'Volkan', 'Yasin', 'Yavuz', 'Yiğit', 'Yusuf', 'Zafer', 'Zeki',
    'Aslı', 'Ayşe', 'Aylin', 'Azra', 'Berna', 'Beren', 'Buket', 'Burcu', 'Büşra', 'Ceren', 'Ceylin', 'Ebru', 'Ecrin',
    'Eda', 'Ece', 'Ela', 'Elif', 'Emine', 'Esra', 'Fatma', 'Gamze', 'Gizem', 'Gökçe', 'Gülşen', 'Hande', 'Hanife',
    'Hatice', 'Hira', 'Hülya', 'İrem', 'Kübra', 'Leyla', 'Melike', 'Melis', 'Merve', 'Meryem', 'Miray', 'Nazlı',
    'Neslihan', 'Nesrin', 'Nihan', 'Nilay', 'Özge', 'Özlem', 'Pelin', 'Rabia', 'Seda', 'Selin', 'Sevil', 'Sibel',
    'Simge', 'Songül', 'Sude', 'Şerife', 'Tuba', 'Tuğba', 'Zehra', 'Zerrin', 'Zeynep',
  ],
  ambiguousNames: [
    'Ada', 'Alp', 'Aslan', 'Ay', 'Bahar', 'Barış', 'Bulut', 'Can', 'Ceylan', 'Çınar', 'Dağhan', 'Damla', 'Defne',
    'Deniz', 'Derya', 'Dilek', 'Doruk', 'Duygu', 'Ekin', 'Eylül', 'Filiz', 'Gül', 'Güneş', 'Güney', 'Ilgaz', 'Irmak',
    'Kartal', 'Kaya', 'Kumsal', 'Kuzey', 'Meltem', 'Mutlu', 'Nehir', 'Nisan', 'Nur', 'Orman', 'Özgür', 'Pınar',
    'Poyraz', 'Rüzgar', 'Sevgi', 'Su', 'Şelale', 'Tan', 'Toprak', 'Tuna', 'Umut', 'Ümit', 'Yağmur', 'Yasemin', 'Yıldız',
  ],
  health: [
    'adhd', 'alerji', 'alzheimer', 'ameliyat', 'anksiyete', 'astım', 'bipolar', 'böbrek yetmezliği', 'bypass',
    'çölyak', 'dehb', 'demans', 'depresyon', 'diyabet', 'diyaliz', 'down sendromu', 'engelli', 'epilepsi', 'gebe',
    'gluten intoleransı', 'hamile', 'hasta', 'hepatit', 'hipertansiyon', 'hiv', 'insülin', 'kalp pili', 'kanser',
    'kemoterapi', 'laktoz intoleransı', 'migren', 'multipl skleroz', 'otizm', 'panik atak', 'parkinson', 'sara nöbeti',
    'serebral palsi', 'şeker hastalığı', 'şizofreni', 'tansiyon hastası', 'tekerlekli sandalye', 'tüberküloz', 'verem',
  ],
  special: [
    'abdest', 'alevi', 'ateist', 'ayin', 'biseksüel', 'cemevi', 'cezaevi', 'çerkez', 'deist', 'ermeni', 'eşcinsel',
    'hıristiyan', 'hristiyan', 'hükümlü', 'kilise ayini', 'kürt', 'lezbiyen', 'lgbt', 'müslüman', 'namaz', 'oruç',
    'sabıka', 'sendika', 'sinagog', 'sünni', 'süryani', 'şartlı tahliye', 'şii', 'teravih', 'transseksüel', 'umre',
    'yahudi', 'yezidi',
  ],
} as const;
