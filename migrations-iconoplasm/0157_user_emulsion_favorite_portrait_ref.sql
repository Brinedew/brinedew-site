-- B-1347: remember which portrait a reader starred, per favorite emulsion.
-- A star used to persist only the emulsion family ID, so the Favorites view
-- could not show the exact portrait the reader clicked. portrait_ref_json
-- holds {symbol, asset_sha256, emulsion_id} for the clicked portrait, or ''
-- for favorites starred from places with no single portrait (picker cards)
-- and for every row that predates this column; readers fall back to the
-- style's top published preview in those cases.
--
-- Cost: ADD COLUMN with a constant default is a metadata-only change in
-- SQLite/D1 (0 rows written), like 0148's drops in reverse.

ALTER TABLE icono_user_emulsion_favorites
  ADD COLUMN portrait_ref_json TEXT NOT NULL DEFAULT '';
