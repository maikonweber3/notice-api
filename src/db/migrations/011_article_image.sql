-- Imagem de capa capturada do feed (enclosure/media/description) ou og:image.
ALTER TABLE articles ADD COLUMN IF NOT EXISTS image_url TEXT;

CREATE INDEX IF NOT EXISTS idx_articles_missing_image
  ON articles (id)
  WHERE image_url IS NULL;
