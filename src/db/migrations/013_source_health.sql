-- Saúde das fontes: resultado da última coleta de cada feed (gravado pelo notice-worker).
-- Só adiciona colunas (com IF NOT EXISTS); nada é apagado.
ALTER TABLE sources ADD COLUMN IF NOT EXISTS last_checked_at TIMESTAMPTZ;
ALTER TABLE sources ADD COLUMN IF NOT EXISTS last_success_at TIMESTAMPTZ;
ALTER TABLE sources ADD COLUMN IF NOT EXISTS last_error TEXT;
ALTER TABLE sources ADD COLUMN IF NOT EXISTS last_error_at TIMESTAMPTZ;
ALTER TABLE sources ADD COLUMN IF NOT EXISTS consecutive_failures INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sources ADD COLUMN IF NOT EXISTS last_item_count INTEGER;
ALTER TABLE sources ADD COLUMN IF NOT EXISTS last_inserted_count INTEGER;
ALTER TABLE sources ADD COLUMN IF NOT EXISTS last_newest_item_at TIMESTAMPTZ;
ALTER TABLE sources ADD COLUMN IF NOT EXISTS last_duration_ms INTEGER;
