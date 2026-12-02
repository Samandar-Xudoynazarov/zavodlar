-- Narx tarixi, oylik narx muhri va material hisoboti versiyalari.
-- Faqat yangi jadval va ustunlar qo'shiladi: mavjud moliyaviy ma'lumotlar o'zgartirilmaydi.

/* ---------- Material narxi tarixi: har o'zgarish qaysi oy uchun, kim, qachon ---------- */
CREATE TABLE IF NOT EXISTS material_price_history (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id  uuid NOT NULL REFERENCES factories(id),
  material_id uuid NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  month       text NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),   -- narx qaysi oydan amal qiladi ('0000-00' — boshlang'ich narx)
  old_price   numeric CHECK (old_price >= 0),                  -- NULL — material yaratilganda
  new_price   numeric NOT NULL CHECK (new_price >= 0),
  source      text NOT NULL DEFAULT 'edit' CHECK (source IN ('create', 'edit', 'audit')),
  changed_by  jsonb,
  changed_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS material_price_history_material ON material_price_history (factory_id, material_id, month, changed_at);
CREATE INDEX IF NOT EXISTS material_price_history_month ON material_price_history (factory_id, month);

-- Eski o'zgarishlar dastur jurnalidan (audit_log) tiklanadi: oy — o'zgartirilgan sana (Toshkent vaqti) bo'yicha
INSERT INTO material_price_history (factory_id, material_id, month, old_price, new_price, source, changed_by, changed_at)
SELECT a.factory_id, m.id, CASE WHEN a.action = 'create' THEN '0000-00' ELSE to_char(a.created_at AT TIME ZONE 'Asia/Tashkent', 'YYYY-MM') END,
       CASE WHEN a.action = 'create' THEN NULL
            WHEN (c->>'a') ~ '^[0-9]+(\.[0-9]+)?$' THEN (c->>'a')::numeric
            ELSE 0 END,
       (c->>'b')::numeric, 'audit', a."user", a.created_at
  FROM audit_log a
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(a.changes) = 'array' THEN a.changes ELSE '[]'::jsonb END) c
  JOIN materials m ON m.id::text = a.entity_id AND m.factory_id = a.factory_id
 WHERE a.entity = 'material' AND a.action IN ('create', 'update') AND c->>'p' = 'price'
   AND (c->>'b') ~ '^[0-9]+(\.[0-9]+)?$'
   AND NOT EXISTS (SELECT 1 FROM material_price_history h WHERE h.material_id = m.id);

/* ---------- Oy yopilganda muhrlanadigan narxlar va kalkulyatsiyalar ---------- */
CREATE TABLE IF NOT EXISTS finance_month_snapshots (
  factory_id  uuid NOT NULL REFERENCES factories(id),
  month       text NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  materials   jsonb NOT NULL DEFAULT '[]',   -- [{id, name, unit, group, price, recipe, writeoff, electrodeBase, isElectrode}]
  products    jsonb NOT NULL DEFAULT '[]',   -- [{id, code, name, sort, norms, calc}]
  settings    jsonb NOT NULL DEFAULT '{}',   -- {electrodePct, costSchemes}
  created_by  jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (factory_id, month)
);

/* ---------- Material hisoboti: har saqlash alohida versiya ---------- */
ALTER TABLE acct_reports ADD COLUMN IF NOT EXISTS with_brak boolean NOT NULL DEFAULT false;
ALTER TABLE acct_reports ADD COLUMN IF NOT EXISTS price_source text NOT NULL DEFAULT '';
ALTER TABLE acct_reports ADD COLUMN IF NOT EXISTS version int NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS acct_report_versions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id     uuid NOT NULL REFERENCES factories(id),
  month          text NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  version        int NOT NULL CHECK (version > 0),
  date           text NOT NULL DEFAULT '',
  rows           jsonb NOT NULL DEFAULT '[]',
  prices         jsonb NOT NULL DEFAULT '{}',  -- {materialId: narx} — hisobot qaysi narxlar bilan tuzilgani
  with_brak      boolean NOT NULL DEFAULT false,
  price_source   text NOT NULL DEFAULT '',
  qty_total      numeric NOT NULL DEFAULT 0,
  material_total numeric NOT NULL DEFAULT 0,
  other_total    numeric NOT NULL DEFAULT 0,
  director       text NOT NULL DEFAULT '',
  chief          text NOT NULL DEFAULT '',
  accountant     text NOT NULL DEFAULT '',
  reason         text NOT NULL DEFAULT '',
  saved_by       jsonb,
  saved_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (factory_id, month, version)
);

-- Mavjud hisobotlar 1-versiya bo'lib yoziladi (ularning qatorlari va jamilari o'zgarmaydi)
INSERT INTO acct_report_versions (factory_id, month, version, date, rows, qty_total, material_total, other_total, director, chief, accountant, reason, saved_by, saved_at)
SELECT r.factory_id, r.month, 1, r.date, r.rows,
       COALESCE((SELECT sum(COALESCE((e->>'qty')::numeric, 0)) FROM jsonb_array_elements(r.rows) e), 0),
       COALESCE((SELECT sum(round(COALESCE((e->>'unitCost')::numeric, 0)) * COALESCE((e->>'qty')::numeric, 0)) FROM jsonb_array_elements(r.rows) e), 0),
       r.other_costs, r.director, r.chief, r.accountant, 'Yangilanishdan oldin saqlangan hisobot', r.updated_by, r.updated_at
  FROM acct_reports r
 WHERE r.version = 0
ON CONFLICT (factory_id, month, version) DO NOTHING;
UPDATE acct_reports SET version = 1 WHERE version = 0;
