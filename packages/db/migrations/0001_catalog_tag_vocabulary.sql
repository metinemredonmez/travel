-- His etiketi sözlüğü (PRD Ek A.5; 41-data-model "catalog.tag").
-- Grup değerleri istemci sözleşmesiyle aynıdır (43-openapi.yaml Tag.group).

-- migrate:up
CREATE SCHEMA catalog AUTHORIZATION migrator;

CREATE TABLE catalog.tag_vocabulary_version (
  version               smallint    PRIMARY KEY CHECK (version >= 1),
  published_at          timestamptz NOT NULL DEFAULT now(),
  published_by_admin_id uuid        NULL,
  change_note           text        NOT NULL CHECK (char_length(change_note) BETWEEN 1 AND 500),
  -- İlk sürüm sistem tohumudur; sonraki her sürümü bir admin yayımlar (admin tablosu gelince FK eklenir).
  CONSTRAINT tag_vocabulary_version_publisher_ck
    CHECK (version = 1 OR published_by_admin_id IS NOT NULL)
);

CREATE TABLE catalog.tag (
  code          text     PRIMARY KEY CHECK (code ~ '^[a-z_]{2,40}$'),
  tag_group     text     NOT NULL CHECK (tag_group IN ('nature','atmosphere','accommodation','camping','activity','access')),
  label_tr      text     NOT NULL CHECK (char_length(label_tr) BETWEEN 1 AND 40),
  label_en      text     NULL     CHECK (char_length(label_en) BETWEEN 1 AND 40),
  applies_to    text[]   NOT NULL CHECK (applies_to <@ ARRAY['place','unit','experience','vibe']::text[] AND cardinality(applies_to) > 0),
  sort_order    smallint NOT NULL UNIQUE,
  introduced_in smallint NOT NULL REFERENCES catalog.tag_vocabulary_version (version),
  retired_in    smallint NULL     REFERENCES catalog.tag_vocabulary_version (version),
  CONSTRAINT tag_retired_after_introduced_ck CHECK (retired_in IS NULL OR retired_in > introduced_in)
);

-- app_api katalog temel tablolarını okuyamaz; yalnız yayın görünümlerini okur (40 §4.4, AZ-02, DAT-04).
CREATE VIEW catalog.v_published_tag AS
SELECT t.code, t.tag_group, t.label_tr, t.sort_order, v.version AS vocabulary_version
FROM catalog.tag AS t
CROSS JOIN (SELECT max(version) AS version FROM catalog.tag_vocabulary_version) AS v
WHERE t.introduced_in <= v.version
  AND (t.retired_in IS NULL OR t.retired_in > v.version);

-- migrate:down
DROP VIEW catalog.v_published_tag;
DROP TABLE catalog.tag;
DROP TABLE catalog.tag_vocabulary_version;
DROP SCHEMA catalog;
