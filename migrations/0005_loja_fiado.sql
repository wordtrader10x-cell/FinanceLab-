-- Loja do MEI + caderneta de fiado (28/12/2026, pedidos de Paulo):
-- produto por QR/código de barras, estoque, venda com baixa, relatório do
-- dia e fiado/empréstimo com lembrete. Pix cai direto na chave do usuário:
-- o FinanceLab nunca segura dinheiro de ninguém.
ALTER TABLE magnata_preferences ADD COLUMN IF NOT EXISTS pix_key TEXT;
ALTER TABLE magnata_preferences ADD COLUMN IF NOT EXISTS pix_name TEXT;
ALTER TABLE magnata_preferences ADD COLUMN IF NOT EXISTS pix_city TEXT;

CREATE TABLE IF NOT EXISTS loja_products (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (cost_cents >= 0),
  price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  last_sold_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id),
  UNIQUE (user_id, code)
);

CREATE TABLE IF NOT EXISTS loja_sales (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  product_id TEXT,
  product_name TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  unit_cost_cents INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost_cents >= 0),
  payment_method TEXT NOT NULL DEFAULT 'pix' CHECK (payment_method IN ('pix', 'dinheiro', 'fiado')),
  sale_date DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS loja_sales_user_date_idx ON loja_sales (user_id, sale_date);

CREATE TABLE IF NOT EXISTS fiado_receivables (
  id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  debtor_name TEXT NOT NULL,
  phone TEXT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  description TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'fiado' CHECK (kind IN ('fiado', 'emprestimo')),
  created_date DATE NOT NULL DEFAULT CURRENT_DATE,
  due_date DATE,
  paid_at TIMESTAMPTZ,
  reminded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS fiado_user_open_idx ON fiado_receivables (user_id, paid_at, due_date);
