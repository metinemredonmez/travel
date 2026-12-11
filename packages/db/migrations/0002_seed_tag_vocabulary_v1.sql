-- Sözlüğün ilk sürümü: PRD Ek A.5'teki 36 etiket, PRD'deki sırayla.
-- Bütün ortamlarda bulunan başvuru verisidir (41-data-model §18.3); tesis verisi değildir.
-- applies_to eşlemesi gruba göre bir ürün varsayımıdır (V); PRD bunu etiket bazında tanımlamıyor.

-- migrate:up
INSERT INTO catalog.tag_vocabulary_version (version, change_note)
VALUES (1, 'İlk sürüm: PRD Ek A.5 (11.12.2026)');

INSERT INTO catalog.tag (code, tag_group, label_tr, applies_to, sort_order, introduced_in) VALUES
  ('lakeside',     'nature',        'göl kenarı',           '{place,experience,vibe}',      1, 1),
  ('seaside',      'nature',        'deniz kenarı',         '{place,experience,vibe}',      2, 1),
  ('forest',       'nature',        'orman',                '{place,experience,vibe}',      3, 1),
  ('mountain',     'nature',        'dağ',                  '{place,experience,vibe}',      4, 1),
  ('river',        'nature',        'dere/nehir',           '{place,experience,vibe}',      5, 1),
  ('waterfall',    'nature',        'şelale',               '{place,experience,vibe}',      6, 1),
  ('longoz',       'nature',        'longoz/sulak orman',   '{place,experience,vibe}',      7, 1),
  ('quiet',        'atmosphere',    'sakin',                '{place,experience,vibe}',      8, 1),
  ('lively',       'atmosphere',    'hareketli',            '{place,experience,vibe}',      9, 1),
  ('romantic',     'atmosphere',    'romantik',             '{place,experience,vibe}',     10, 1),
  ('family',       'atmosphere',    'aile',                 '{place,experience,vibe}',     11, 1),
  ('kids',         'atmosphere',    'çocuk dostu',          '{place,experience,vibe}',     12, 1),
  ('stargazing',   'atmosphere',    'yıldız gözlemi',       '{place,experience,vibe}',     13, 1),
  ('pet_friendly', 'accommodation', 'evcil hayvan kabul',   '{place,unit,vibe}',           14, 1),
  ('fireplace',    'accommodation', 'şömine',               '{place,unit,vibe}',           15, 1),
  ('hot_tub',      'accommodation', 'jakuzi',               '{place,unit,vibe}',           16, 1),
  ('pool',         'accommodation', 'havuz',                '{place,unit,vibe}',           17, 1),
  ('bbq',          'accommodation', 'mangal',               '{place,unit,vibe}',           18, 1),
  ('breakfast',    'accommodation', 'kahvaltı dahil',       '{place,unit,vibe}',           19, 1),
  ('kitchen',      'accommodation', 'mutfak',               '{place,unit,vibe}',           20, 1),
  ('parking',      'accommodation', 'otopark',              '{place,unit,vibe}',           21, 1),
  ('tent_pitch',   'camping',       'çadır alanı',          '{place,unit,vibe}',           22, 1),
  ('caravan',      'camping',       'karavan',              '{place,unit,vibe}',           23, 1),
  ('electricity',  'camping',       'elektrik',             '{place,unit,vibe}',           24, 1),
  ('shower_wc',    'camping',       'duş/WC',               '{place,unit,vibe}',           25, 1),
  ('campfire',     'camping',       'ateş yakılabilir',     '{place,unit,vibe}',           26, 1),
  ('hiking',       'activity',      'yürüyüş',              '{place,experience,vibe}',     27, 1),
  ('cycling',      'activity',      'bisiklet',             '{place,experience,vibe}',     28, 1),
  ('watersports',  'activity',      'su sporları',          '{place,experience,vibe}',     29, 1),
  ('atv',          'activity',      'ATV',                  '{place,experience,vibe}',     30, 1),
  ('paragliding',  'activity',      'yamaç paraşütü',       '{place,experience,vibe}',     31, 1),
  ('horse_riding', 'activity',      'binicilik',            '{place,experience,vibe}',     32, 1),
  ('boat',         'activity',      'tekne',                '{place,experience,vibe}',     33, 1),
  ('snow',         'activity',      'kar/kış',              '{place,experience,vibe}',     34, 1),
  ('accessible',   'access',        'erişilebilir',         '{place,unit,experience,vibe}', 35, 1),
  ('vegetarian',   'access',        'vejetaryen seçenek',   '{place,experience,vibe}',     36, 1);

-- migrate:down
DELETE FROM catalog.tag WHERE introduced_in = 1;
DELETE FROM catalog.tag_vocabulary_version WHERE version = 1;
