-- Face ID terminalidan kelgan o'tish yozuvlari (xom holda). Tabelni o'zi o'zgartirmaydi.
CREATE TABLE hr_face_events (
  factory_id uuid NOT NULL REFERENCES factories(id) ON DELETE CASCADE,
  device text NOT NULL,
  serial_no bigint NOT NULL,
  event_at timestamptz NOT NULL,
  person_no text NOT NULL,
  person_name text NOT NULL DEFAULT '',
  method integer NOT NULL,
  mark text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (factory_id, device, serial_no, event_at)
);
CREATE INDEX hr_face_events_day ON hr_face_events (factory_id, event_at);
