-- Forgets which secret versions were files. The values are untouched.
ALTER TABLE secret_versions DROP COLUMN file_size;
ALTER TABLE secret_versions DROP COLUMN file_encoding;
ALTER TABLE secret_versions DROP COLUMN file_name;
