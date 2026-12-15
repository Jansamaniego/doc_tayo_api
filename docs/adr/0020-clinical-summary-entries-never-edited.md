# ADR-0020: Clinical summary entries are never edited or deleted; mistakes are marked "entered in error"

Status: **Accepted** (2026-12-15, plans/04-clinical-history H3, H4, H5; built in sub-phase 5.4a, [plans/04-clinical-history.md](../../plans/04-clinical-history.md) §4, §5, §8).

## Context

A patient's clinical summary (allergies, conditions, medications, past, family and social history) is read before every treatment decision. An allergy that silently disappears, or a drug name rewritten in place, can harm a patient, and the audit log stores field names only (never values), so a rewritten text could not be recovered from it. Signed consultations are already immutable (ADR-0015), but the summary is a living list: entries stop being true (an allergy outgrown, a condition resolved, a drug stopped) and some were wrong from the start.

## Decision

- **Content never changes.** Each entry's clinical columns (substance, description, drug, dates it started, notes, author) are written once. The runtime role has no `UPDATE` on them, no `DELETE` and no `TRUNCATE` on the four tables; a column grant lets it change only the lifecycle columns (`status`, `status_reason`, `resolved_on` / `stopped_on`, `version`, `updated_by_membership_id`, `updated_at`). The API has no edit or delete endpoint.
- **Lifecycle, not removal.** An allergy is made `inactive` (with a reason), a condition `resolved`, a medication `stopped`. A mistake is marked `entered_in_error` (with a reason) and entered again; nothing leaves that status. Entries in error are hidden from the summary unless asked for, never removed. A condition that comes back is a new entry.
- **An empty list is not "none".** Whether allergies were ever asked about is its own fact: a clinician confirms "no known allergies", and the summary's `allergyState` is `has_allergies`, `no_known_allergies` or `not_assessed`. Recording an allergy ends the confirmation; the two take a row lock on the patient's assessment row, so they cannot both stand.
- **Who:** clinical roles only. A nurse records what the patient reports (allergies, medications, history) and the "no known allergies" confirmation; only a doctor (`encounters.document`) records a condition or takes anything off a list. Reception, owners and clinic admins without a clinical role see nothing, allergies included; the free-text `patients.allergies` field was moved into the summary and removed from the patient API.
- **History from before the clinic:** dates are partial (`YYYY`, `YYYY-MM`, `YYYY-MM-DD`), so what a patient half remembers is entered as summary entries; consultations are not backdated.

## Alternatives considered

- Editable entries with a revision table: friendlier for a typo, but more to build and to show, and the current value could still be changed by a bug or a raw statement.
- Deleting wrong entries: simplest, but a clinician who acted on the wrong entry could never see that it was there.
- Keeping allergies on the patient record for reception: a warning helps the front desk, but it is clinical data shown to non-clinical staff; a "has allergies" flag can be added if clinicians ask for it (plans/04-clinical-history §14 item 2).

## Consequences

- Correcting a typo takes two steps (mark in error, enter again) and leaves the wrong entry in the record, visible on request.
- The list only grows; each section is capped at 200 entries per patient so the summary is one unpaginated answer.
- Moving `patients.allergies` broke the patient API (`allergies` left the bodies and responses; sending it is `400 UNKNOWN_FIELD`), and each existing allergy text became one active entry, kept as typed, for a doctor to review.
