-- Logistika: har bir reys (sana + накладная, bo'lmasa mashina) uchun yo'l haqi va boshqa zavodlardan kelgan mahsulot (Приход).
-- Faqat yangi jadvallar: mavjud ma'lumot o'zgarmaydi.
CREATE TABLE IF NOT EXISTS logistics_costs (
  factory_id uuid NOT NULL REFERENCES factories(id),
  scope      text NOT NULL,                 -- buyurtma id yoki '' (buyurtmaga bog'lanmagan jo'natma)
  trip_key   text NOT NULL,                 -- 'YYYY-MM-DD|n:<накладная>' yoki 'YYYY-MM-DD|v:<mashina>'
  amount     numeric(18,2) CHECK (amount >= 0),
  own        boolean NOT NULL DEFAULT false, -- o'z mashinasi («Свои»)
  updated_by jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (factory_id, scope, trip_key)
);
CREATE TABLE IF NOT EXISTS logistics_incoming (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id  uuid NOT NULL REFERENCES factories(id),
  date        text NOT NULL CHECK (date ~ '^\d{4}-\d{2}-\d{2}$'),
  product     text NOT NULL,
  unit        text NOT NULL DEFAULT 'Шт',
  qty         numeric NOT NULL CHECK (qty > 0),
  source      text NOT NULL DEFAULT '',
  dispatch_no text NOT NULL DEFAULT '',
  vehicle     text NOT NULL DEFAULT '',
  amount      numeric(18,2) CHECK (amount >= 0),
  own         boolean NOT NULL DEFAULT false,
  created_by  jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS logistics_incoming_date ON logistics_incoming (factory_id, date);
