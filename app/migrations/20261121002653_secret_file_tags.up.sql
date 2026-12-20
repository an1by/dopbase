-- A stored secret version can be a file. These columns keep what the file
-- was: its own name, how the value holds it (`text` as it is, or `base64`
-- for binary), and its size in bytes before any encoding. The value itself
-- stays encrypted text in `ciphertext`.
--
-- The three are set together or all left NULL; the secret store enforces
-- that. Each check names only its own column, so the down migration can drop
-- the columns again. They stay when retention expires a version's value, so
-- history can still say an expired version was a file.
ALTER TABLE secret_versions ADD COLUMN file_name TEXT;
ALTER TABLE secret_versions ADD COLUMN file_encoding TEXT
  CHECK (file_encoding IN ('text', 'base64'));
ALTER TABLE secret_versions ADD COLUMN file_size INTEGER
  CHECK (file_size >= 1);
