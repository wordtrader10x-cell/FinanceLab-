-- MAGNATA no FinanceLab (28/12/2026): memória/histórico persistente por
-- usuário. Sair e voltar não perde a conversa. Anexo de foto não é guardado
-- no banco (só o nome do arquivo), por privacidade e tamanho.
CREATE TABLE IF NOT EXISTS magnata_messages (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  attachment_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS magnata_messages_user_created_idx
  ON magnata_messages (user_id, created_at);

CREATE TABLE IF NOT EXISTS magnata_preferences (
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  treatment TEXT NOT NULL DEFAULT 'senhor' CHECK (treatment IN ('senhor', 'madame')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id)
);
