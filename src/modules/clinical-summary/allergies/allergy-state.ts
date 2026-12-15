export const ALLERGY_STATES = [
  'has_allergies',
  'no_known_allergies',
  'not_assessed',
] as const;
export type AllergyState = (typeof ALLERGY_STATES)[number];

/**
 * Derived, never stored (plans/04-clinical-history §4): an empty list alone
 * does not mean "no allergies", only a clinician's confirmation does.
 */
export function deriveAllergyState({
  activeAllergyCount,
  noKnownAllergiesAt,
}: {
  activeAllergyCount: number;
  noKnownAllergiesAt: Date | null;
}): AllergyState {
  if (activeAllergyCount > 0) return 'has_allergies';
  if (noKnownAllergiesAt) return 'no_known_allergies';
  return 'not_assessed';
}
