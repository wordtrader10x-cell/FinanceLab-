CREATE TABLE IF NOT EXISTS budget_transactions (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0 AND amount_cents <= 1000000000),
  category_id TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  transaction_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS budget_transactions_user_date_idx
  ON budget_transactions (user_id, transaction_date DESC);

CREATE TABLE IF NOT EXISTS budget_month_goals (
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  month_key TEXT NOT NULL CHECK (month_key ~ '^[0-9]{4}-[0-9]{2}$'),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0 AND amount_cents <= 1000000000),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, month_key)
);
