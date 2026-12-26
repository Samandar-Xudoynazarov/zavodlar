-- Face ID raqami qaysi xodimniki: ismi mos kelmagan odamni kadrlar bir marta bog'laydi
CREATE TABLE hr_face_links (
  factory_id uuid NOT NULL REFERENCES factories(id) ON DELETE CASCADE,
  person_no text NOT NULL,
  employee_id uuid NOT NULL,
  created_by jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (factory_id, person_no),
  FOREIGN KEY (factory_id, employee_id) REFERENCES hr_employees(factory_id, id) ON DELETE CASCADE
);
