# Later — Deferred Work Register

Everything we **decided to do later** (not in any approved phase), in one place. Each item has an id; the plan or doc where the decision was made carries the same marker, so either side can be found with:

```bash
grep -rn "TODO-LATER" plan.md plans/ docs/   # every marked decision
grep -rn "L-07" .                            # one item, both ends
```

Rules:

- An item enters here **when it is deferred**, with its marker added at the source in the same change (CLAUDE.md, "Plans and Docs Stay Aligned With the Code").
- When an item is scheduled into a phase, move it to that phase's child plan and change its status here to `Scheduled (Phase N)`; when it ships, mark it `Done` with the date. Ids are never reused.
- Work already planned in Phases 4–7 is **not** listed here (see `plan.md` §10). Open questions that need someone's answer stay in `plan.md` §15.

---

## Product features

| Id | Item | Do it when | Source |
|---|---|---|---|
| L-01 | Staff phone number on the profile (`users.phone`, normalized E.164, editable through `PATCH /me`) | A workflow needs it: staff SMS, a staff contact list, or the profile screen asks for it | plans/03 D3 |
| L-02 | Admin-triggered password-reset email for a member (`POST /members/:id/password-reset`, `members.manage`) | Clinics report staff who cannot use "forgot password" themselves | plans/03 D9 |
| L-03 | A member leaves a clinic by themselves, and self-demotion when another owner exists | Someone asks to leave without an admin; needs its own last-owner rules | plans/03 D5 |
| L-04 | Custom roles: API to create and edit tenant roles and their permissions (the schema already supports it) | A clinic needs a role the five templates do not cover | plan.md §5.1, plans/01 §3.2 |
| L-05 | Public self-service clinic signup (currently platform-admin provisioning, invitation-only staff) | Moving past the controlled pilot | plan.md Q3, plans/02 D3 |
| L-06 | MFA (TOTP) and SSO; platform admins and clinic owners first | Strongly recommended soon after launch | plans/02 §3.2, plans/03 §17 |
| L-07 | Patient portal: patient principals and `patient_portal_links` (the design is kept portal-ready) | A later phase after the clinic APIs | plan.md §3.3, plans/02 §3.2 |
| L-08 | Branch-restricted memberships (access to some branches only) | A multi-branch clinic needs it | plan.md §13 |
| L-09 | Duplicate-patient merge | Patients exist (Phase 5) and duplicates become a problem | plan.md §6.5 |
| L-10 | Hard delete of never-used branches (today: deactivate only, no `DELETE /branches`) | Something references branches and the "never used" rule can be checked | plans/01 §9 |
| L-11 | SMS reminders and push notifications | An SMS provider is chosen (Q6) | plan.md §13, Q6 |
| L-12 | Analytics, PhilHealth claims, lab/HL7/FHIR integrations | After the core clinic phases | plan.md §13 |
| L-30 | Block whole days for a practitioner or branch (leave, holidays): no bookings, and availability shows none | A clinic asks for it, or clinicians answer Q8 item 5 | plans/04-appointments A12 |
| L-31 | Recurring appointments (a series booked at once) | Clinics with regular follow-ups ask for it | plans/04-appointments A12 |
| L-32 | Undo an appointment transition (un-check-in, reinstate a cancelled or no-show appointment) | Reception reports mistakes that booking again does not solve | plans/04-appointments A6, A12 |
| L-33 | A reminder or list of consultations left unsigned past their day (beyond `GET /encounters?status=draft`) | Doctors leave drafts unsigned and clinics ask for a nudge | plans/04-encounters E14 |
| L-34 | Backdated consultations, for entering paper records | A clinic migrating from paper asks for it (5.4a's summary entries may be enough) | plans/04-encounters E14 |
| L-36 | Dangerous-drug (S2) prescriptions and the DOH special (yellow) prescription form | Clinicians confirm the legal requirements and a clinic needs it | plans/04-prescriptions P15, plans/04 §3.2 |
| L-37 | Server-side prescription PDF, and sending a prescription to the patient by email or SMS (today the frontend prints the print document) | **Done** (Phase 5, sub-phase 5.5d, `plans/04-prescription-sharing.md`, 2026-12-17): the PDF (5.5d-1), email (5.5d-2) and share links with a verification QR (5.5d-3); SMS stays deferred as L-47 | plans/04-prescriptions P9, P15 |
| L-38 | Clinic logo on the prescription header (a tenant-level image; reuse the signature storage) | A clinic asks for branded prescriptions | plans/04-prescriptions P15 |
| L-39 | Drug catalogue / formulary with autocomplete for prescription items | Doctors ask for faster entry or fewer misspelled generic names | plans/04-prescriptions P15 |
| L-43 | One-step links from a consultation to the clinical summary: add a diagnosis to the problem list (`patient_conditions.source_encounter_id`, `POST /encounters/:id/diagnoses/:diagnosisId/add-to-problem-list`) and a prescription item to the current medications; nothing added automatically | Doctors find re-typing a diagnosis or a drug into the summary slow | plans/04-clinical-history §9, H1; plans/04-encounters §15 |
| L-44 | Immunisation records (vaccines given, schedule) in the clinical summary | The first clinics see many children, or a clinician asks for it (plans/04-clinical-history §14 item 4) | plans/04-clinical-history H6 |
| L-45 | Drug–allergy and drug–drug warnings when prescribing | A coded drug list exists (L-39) | plans/04-clinical-history §3 |
| L-46 | Sending a prescription from the server through Messenger (Send API) or Viber (bot or Business Messages) | A clinic has a Facebook Page or Viber account its patients opt in to, and the share sheet of 5.5d is not enough; Messenger needs the patient to message the Page first (24-hour window), Viber bots need a subscription, Viber Business Messages go through paid partners | plans/04-prescription-sharing §2, S1 |
| L-47 | Sending a prescription's share link by SMS from the server | An SMS provider is chosen (L-11, Q6) and 5.5d-3 is built | plans/04-prescription-sharing §3 |
| L-48 | Record the address a prescription was emailed to (today the audit row says only `patientEmail` or `otherEmail`): needs a place for values in the audit log, which holds field names only | The privacy officer or a clinic asks to know exactly where a prescription went (plans/04-prescription-sharing §14 item 5) | plans/04-prescription-sharing §9, §15 5.5d-2 |
| L-42 | ICD-10 search by abbreviations and lay terms (`UTI`, "sugar"): the CDC's ICD-10-CM index file (synonyms, "see also") or our own synonym list; and faster multi-word search (common words such as "fracture of femur" take about 0.4 s on the full list) | Doctors report that the search misses what they type, or it is too slow | ADR-0019, plans/04-core-clinic-apis §19 |

## Security and data

| Id | Item | Do it when | Source |
|---|---|---|---|
| L-13 | PostgreSQL row-level security on clinical tables (roles and schema are already RLS-ready) | Phase 7 spike, or earlier if Q2 asks for it | plan.md §3.6, ADR-0010 |
| L-14 | Log cross-tenant record `404`s as security events (only membership denials are logged today) | Domain code can tell "foreign id" from "unknown id" (Phase 5 resources) | plans/01 §17 |
| L-15 | Tamper-evident (hash-chained) audit logs | Compliance or a customer asks for it | plan.md §13 |
| L-16 | Equal work for `forgot password` on known and unknown emails (timing difference is small but real) | Hardening pass (Phase 7) | plans/02 §19 Known limits |
| L-17 | Make `npm audit` blocking in CI (informational today) | The current advisory baseline is understood | plan.md §8 item 18 |
| L-29 | `branch.created` audits every field of the DTO, sent or not (`Object.keys(dto)` also lists declared fields that are `undefined`: a branch created with only a name records six fields). Patients list only what was sent (plans/04 §19, 5.1); give branches the same fix with a regression test | Next time the branches module is touched, or the audit review before go-live | plans/04 §19 |
| L-40 | PKI digital signature on electronic prescriptions (today an image of the handwritten signature) | Regulation or pharmacies require it for electronic prescriptions (plans/04-prescriptions §16 item 5) | plans/04-prescriptions §8.3, P15 |
| L-28 | Encrypt remembered idempotent responses at rest (`@nestjs/idempotency` supports `encryption.keys`; they can hold patient data for up to 24 hours) | Production hardening (Phase 7), together with key management for the JWT secrets | ADR-0016, docs/security-privacy.md |

## Infrastructure and dependencies

| Id | Item | Do it when | Source |
|---|---|---|---|
| L-18 | Shared rate-limit store (counters are per process, in memory) | More than one API instance runs | plans/02 §3.2, D8 |
| L-19 | Redis and BullMQ queues, caching | Volume requires it; the Compose/config structure already allows adding them | plan.md §2.1, §13 |
| L-20 | Full-text search engine | PostgreSQL trigram search proves insufficient | plan.md §13 |
| L-21 | Production email provider and sender domain; wire an HTTP transport of `@nestjs/mail` if the provider needs one (only SMTP is wired) | Before go-live | plan.md Q6, ADR-0013 |
| L-22 | Refresh token in the response body instead of the cookie | Only if the frontend and API stop sharing a site | plans/02 §19 #14, ADR-0012 |
| L-23 | Re-evaluate `@nestjs/authentication` | It reaches 1.0, especially for MFA/OIDC (L-06) | plans/02 D1, ADR-0011 |
| L-24 | Upgrade to Prisma 8 | Prisma 8 is GA with matching client and adapter | plans/00 §2, ADR-0001 |
| L-35 | Make `npm run db:test:reset` work: it must also drop the `nest_outbox` schema, and re-apply the schema grants of `scripts/db/grants.sql` after Prisma recreates `public` (today the reset fails, and the runtime role then sees no table; manual steps in docs/database.md) | Next change to the database scripts, or when the test database must be reset again | docs/database.md "Test database" (found 2026-11-29, sub-phase 5.4) |
| L-41 | Find out why `auth-security.e2e-spec.ts` "across login, refresh, switch-tenant, password change/reset, setup, invitations and logout" fails now and then in the full parallel e2e run (2 of 4 runs on 2026-12-01; never alone) and make it reliable | It fails again, or before CI gates on the e2e suite | plans/04-prescriptions §17 (5.5c) |
| L-27 | Re-evaluate `@nestjs/authorization` (not adopted in Phase 4) | It reaches 1.0 **and** can defer deny-by-default to existing guards; or gains query scopes / a tenant hook; or we add GraphQL, WebSockets, MCP or agent transports | ADR-0014, plans/03 D10 |

## Verification gaps (recorded, never executed)

| Id | Item | Source |
|---|---|---|
| L-25 | `docker compose run --rm migrate` and the GitHub Actions run were not executed when Phase 2 completed (`npm run db:test:reset` was run on 2026-11-29 and fails: L-35) | plan.md §10 Phase 2 |
| L-26 | GitHub Actions run with the Phase 3 variables; production build started with `NODE_ENV=production` against a TLS database; full sign-in flow in Docker with real data | plan.md §10 Phase 3 |
