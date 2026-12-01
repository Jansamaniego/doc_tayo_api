-- ICD-10 code lookup (plans/04-core-clinic-apis.md §4.1, §6.7, D8; ADR-0019).
--
-- A global, read-only reference table: the ICD-10-CM code list, loaded by
-- `npm run icd10:load` with the owner role from the CDC's order file. Not
-- tenant-owned. The runtime role may only read it.

-- CreateTable
CREATE TABLE "icd10_codes" (
    "code" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "is_complete" BOOLEAN NOT NULL,
    -- Lower case, no accents, single spaces: what the search compares against.
    "searchable" TEXT GENERATED ALWAYS AS (
        lower(immutable_unaccent(regexp_replace(btrim("description"), '\s+', ' ', 'g')))
    ) STORED,

    CONSTRAINT "icd10_codes_pkey" PRIMARY KEY ("code"),
    CONSTRAINT "icd10_codes_code_check" CHECK ("code" ~ '^[A-Z]([0-9][0-9A-Z]|[A-Z][0-9])(\.[0-9A-Z]{1,4})?$'),
    CONSTRAINT "icd10_codes_description_check" CHECK (length(btrim("description")) > 0)
);

-- Description search (word similarity and substring) and code-prefix search.
CREATE INDEX "icd10_codes_searchable_idx" ON "icd10_codes" USING GIN ("searchable" gin_trgm_ops);
CREATE INDEX "icd10_codes_code_idx" ON "icd10_codes" USING GIN ("code" gin_trgm_ops);

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON "icd10_codes" FROM doctayo_app;

-- ICD-10-CM codes may have a letter in the third place (`C4A.0`, `Z3A.01`) or,
-- since its 2026 release, in the second (`QA0.0101`).
ALTER TABLE "diagnoses" DROP CONSTRAINT "diagnoses_icd10_code_check";
ALTER TABLE "diagnoses" ADD CONSTRAINT "diagnoses_icd10_code_check"
    CHECK ("icd10_code" ~ '^[A-Z]([0-9][0-9A-Z]|[A-Z][0-9])(\.[0-9A-Z]{1,4})?$');
