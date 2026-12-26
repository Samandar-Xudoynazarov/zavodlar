-- Face ID bo'yicha davomat rejimi: hours — kirish-chiqishdan soat, single — bir marta o'tsa to'liq kun, free — erkin grafik (yarim tundan o'tadigan smena)
ALTER TABLE hr_employees ADD COLUMN attendance_mode text NOT NULL DEFAULT 'hours' CHECK (attendance_mode IN ('hours','single','free'));
-- Ish boshlanish vaqti (HH:MM): faqat hours rejimida, erta kelgan odamga soat shu vaqtdan hisoblanadi. Bo'sh — kelgan vaqtidan
ALTER TABLE hr_employees ADD COLUMN work_start text NOT NULL DEFAULT '' CHECK (work_start ~ '^(([01][0-9]|2[0-3]):[0-5][0-9])?$');
