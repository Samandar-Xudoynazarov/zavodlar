-- Prixod tovar (boshqa zavoddan sotib olib, mijozga jo'natiladigan mahsulot).
-- Jo'natish qatori days.shipments ichida «resale»: true belgisi bilan yoziladi (jadval o'zgarmaydi):
-- buyurtma qoldig'ini kamaytiradi, bizning tayyor mahsulot omboriga va ishlab chiqarishga tegmaydi.
-- Приход yozuviga katalogdagi mahsulot va sotib olish narxi (1 dona uchun) qo'shiladi — qoldiq va foyda shundan.
-- Faqat yangi ustunlar: mavjud ma'lumot o'zgarmaydi.
ALTER TABLE logistics_incoming
  ADD COLUMN IF NOT EXISTS product_id uuid REFERENCES products(id),
  ADD COLUMN IF NOT EXISTS price numeric(18,2) CHECK (price IS NULL OR price >= 0);
CREATE INDEX IF NOT EXISTS logistics_incoming_product ON logistics_incoming (factory_id, product_id) WHERE product_id IS NOT NULL;
