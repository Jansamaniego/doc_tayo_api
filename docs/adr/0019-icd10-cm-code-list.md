# ADR-0019: The ICD-10 lookup searches the ICD-10-CM list, loaded from the CDC's file by a script, and diagnoses are still checked for format only

Status: **Accepted** (2026-12-01, plans/04-core-clinic-apis D8, approved by the product owner with the ICD-10-CM list; built in sub-phase 5.5, [plans/04-core-clinic-apis.md](../../plans/04-core-clinic-apis.md) §4.1, §6.7, §19).

## Context

Doctors record diagnoses with an optional ICD-10 code (sub-phase 5.4), checked only for its shape. They need to find a code by typing its start or words of its description. PhilHealth uses the WHO's ICD-10, which is licensed. The US clinical modification, ICD-10-CM, is published free of charge by the CDC (NCHS) every year, but its codes differ: it has more detail (up to seven characters), and some codes have a letter in the second or third place (`QA0`, `C4A`).

## Decision

- **List:** ICD-10-CM, from the CDC's yearly "order" file (`icd10cm-order-YYYY.txt` in the "Code Descriptions" zip): every code, headings included, with its long description and whether it is complete (`is_complete`: the file's flag for a code "valid for submission", as opposed to a heading). The project's code-format rule is widened to the three shapes the 2026 file contains (`J06`, `C4A`, `QA0`, then an optional dot and up to four more) for both `icd10_codes` and `diagnoses`.
- **Not committed:** the file (about 98 000 codes, 25 MB) is not in the repository. `npm run icd10:load -- <file>` parses it (refusing the whole file, naming the line, on anything unexpected) and replaces the table in one transaction, with the **owner** role. The runtime role may only `SELECT` from `icd10_codes`. A new release is loaded the same way; codes the CDC retired disappear from the search.
- **Global, not per clinic:** `icd10_codes` has no `tenant_id` and is not in the tenant registry. `modules/reference` reads it with the unscoped client (allowed in the architecture test, like `access-control` for the permission catalog).
- **Search:** `GET /icd10-codes?q=` (`reference.read`, every role), up to 20 matches. Text shaped like the start of a code finds codes by prefix (dot optional), shortest first. Anything else, or a code shape that starts no code (`B12`), is matched against an accent-free, lower-case copy of the description: containing the text first, then similar words (trigram word similarity, which tolerates typing errors). Two GIN trigram indexes serve both searches.
- **Diagnoses are not tied to the list.** `icd10Code` stays optional and checked for format only, with no foreign key. A clinic may not have loaded the list, may use WHO codes the list lacks, and signed diagnoses must not depend on a reference table that a new release changes.

## Alternatives considered

- **WHO ICD-10:** what PhilHealth uses, but it needs a licence, which the product does not have.
- **Committing the list, or a migration that inserts it:** every developer and environment would have it, but it adds 25 MB to the repository and a yearly migration of reference data.
- **Validating diagnosis codes against the list:** catches typos, but refuses valid WHO codes and fails while no list is loaded.
- **A search engine or the CDC's index file (synonyms, "see also"):** better for abbreviations and lay terms, but more data and code than the first version needs (`TODO-LATER L-42`).

## Consequences

- Each environment loads the list once (and again for each yearly release). Until then the search answers an empty list and diagnoses work as before.
- A code chosen from the list may not exist in the WHO ICD-10 that PhilHealth uses; claims would need a mapping (an open question for clinicians, plan.md §15 item 8).
- Abbreviations (`UTI`) and lay terms find nothing useful: the descriptions have none (`TODO-LATER L-42`).
- The CDC publishes the list free of charge, and D8 treats it as public domain; its terms for use outside the US were not checked.
- Measured locally on the full list: most searches take a few milliseconds, and common multi-word text ("fracture of femur") about 0.4 s.
