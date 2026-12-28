-- Open Finance dentro do FinanceLab (28/12/2026): registro de conexão por
-- usuário. Quem guarda consentimento/token é o provedor autorizado; aqui
-- NÃO entra senha bancária nem token em texto puro nesta rodada.
CREATE TABLE IF NOT EXISTS open_finance_connections (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  provider TEXT NOT NULL,
  institution_name TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'revoked', 'expired')),
  consent_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS open_finance_connections_user_idx
  ON open_finance_connections (user_id, status);
