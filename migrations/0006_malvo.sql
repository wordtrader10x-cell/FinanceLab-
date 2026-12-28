-- Open Finance via Malvo (28/12/2026): consentimento revogável no banco,
-- importação de saldos/transações e registro da cobrança do consentimento
-- (~R$ 4/consentimento/mês, confirmar contrato). Sem senha bancária, sem
-- token em texto puro: credenciais da Malvo vivem só em variáveis da Vercel.
ALTER TABLE open_finance_connections ADD COLUMN IF NOT EXISTS item_id TEXT;
ALTER TABLE open_finance_connections ADD COLUMN IF NOT EXISTS balance_cents INTEGER;
ALTER TABLE open_finance_connections ADD COLUMN IF NOT EXISTS last_sync_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS open_finance_item_idx
  ON open_finance_connections (item_id) WHERE item_id IS NOT NULL;

-- Transação importada não duplica: id externo do provedor.
ALTER TABLE budget_transactions ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE budget_transactions ADD COLUMN IF NOT EXISTS external_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS budget_tx_external_idx
  ON budget_transactions (user_id, external_id) WHERE external_id IS NOT NULL;

-- Estrutura de assinatura (sem gateway fingido): plano e cobrança do
-- consentimento registrados; cobrar de verdade exige gateway contratado.
CREATE TABLE IF NOT EXISTS user_subscriptions (
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  plan TEXT NOT NULL DEFAULT 'gratis' CHECK (plan IN ('gratis', 'pro')),
  status TEXT NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa', 'pendente', 'cancelada')),
  price_cents INTEGER NOT NULL DEFAULT 0,
  consent_cost_cents INTEGER NOT NULL DEFAULT 400,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id)
);

CREATE TABLE IF NOT EXISTS consent_billing_events (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  item_id TEXT NOT NULL,
  month_key TEXT NOT NULL CHECK (month_key ~ '^[0-9]{4}-[0-9]{2}$'),
  amount_cents INTEGER NOT NULL DEFAULT 400,
  status TEXT NOT NULL DEFAULT 'registrado' CHECK (status IN ('registrado', 'cobrado', 'pago', 'cancelado')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id),
  UNIQUE (user_id, item_id, month_key)
);
