-- Add a word_code column to captures for indexed 3-word lookups.
-- Replaces the O(n) full-table-scan approach with an O(1) indexed query.
ALTER TABLE public.captures ADD COLUMN IF NOT EXISTS word_code text;
ALTER TABLE public.captures ADD COLUMN IF NOT EXISTS word_code_version integer NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS captures_word_code_idx ON public.captures (word_code);
