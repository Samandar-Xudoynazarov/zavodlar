-- Bir kunda 8 soatdan ortiq ishlangan soat necha barobar to'lanadi. Mavjud oylar o'zgarmasin deb standart 1.
ALTER TABLE hr_months ADD COLUMN overtime_rate numeric NOT NULL DEFAULT 1 CHECK (overtime_rate >= 1 AND overtime_rate <= 5);
