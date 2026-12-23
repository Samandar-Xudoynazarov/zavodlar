-- Face ID bo'yicha tabelga avtomatik yozilgan kunlar. Kadrlar keyin o'zgartirgan kun shu orqali ajratiladi va ustiga yozilmaydi.
CREATE TABLE hr_face_days (
  factory_id uuid NOT NULL REFERENCES factories(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL,
  work_date date NOT NULL,
  hours numeric NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (factory_id, employee_id, work_date),
  FOREIGN KEY (factory_id, employee_id) REFERENCES hr_employees(factory_id, id) ON DELETE CASCADE
);
