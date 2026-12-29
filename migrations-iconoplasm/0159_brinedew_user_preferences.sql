-- Per-account cross-device UI preferences (keyed by opaque account_id).
-- Defaults to 'hgnc' so new visitors and accounts without a saved row start on HGNC symbol boxes.
CREATE TABLE IF NOT EXISTS brinedew_user_preferences (
  account_id TEXT PRIMARY KEY,
  intro_map_icon_style TEXT NOT NULL DEFAULT 'hgnc'
    CHECK (intro_map_icon_style IN ('hgnc', 'iconoplasm')),
  updated_at INTEGER NOT NULL
);
