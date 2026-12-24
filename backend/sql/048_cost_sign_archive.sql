-- Kalkulyatsiya PDF tepasidagi «Tasdiqlayman» va tagidagi ПТО imzosi (bo'sh maydon — zavod rekvizitlaridan olinadi)
ALTER TABLE settings ADD COLUMN IF NOT EXISTS cost_sign jsonb NOT NULL DEFAULT '{}';

-- Imzolangan kalkulyatsiyalar arxivi: har oyga bir nechta skaner (PDF yoki rasm)
CREATE TABLE IF NOT EXISTS cost_signed_files (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 factory_id uuid NOT NULL REFERENCES factories(id),
 month text NOT NULL CHECK(month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 title text NOT NULL DEFAULT '',
 name text NOT NULL,
 mime text NOT NULL CHECK(mime IN ('application/pdf','image/jpeg','image/png')),
 size_bytes integer NOT NULL CHECK(size_bytes>0 AND size_bytes<=10485760),
 content_base64 text NOT NULL,
 uploaded_by jsonb NOT NULL,
 uploaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cost_signed_files_month ON cost_signed_files(factory_id,month,uploaded_at);
