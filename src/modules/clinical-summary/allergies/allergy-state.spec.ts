import { deriveAllergyState } from './allergy-state.js';

const CONFIRMED_AT = new Date('2026-12-01T01:00:00.000Z');

describe('deriveAllergyState (plans/04-clinical-history §4)', () => {
  it('is not_assessed for an untouched patient', () => {
    expect(
      deriveAllergyState({ activeAllergyCount: 0, noKnownAllergiesAt: null }),
    ).toBe('not_assessed');
  });

  it('is no_known_allergies when confirmed and nothing is active', () => {
    expect(
      deriveAllergyState({
        activeAllergyCount: 0,
        noKnownAllergiesAt: CONFIRMED_AT,
      }),
    ).toBe('no_known_allergies');
  });

  it('is has_allergies when one is active, confirmed or not', () => {
    expect(
      deriveAllergyState({ activeAllergyCount: 1, noKnownAllergiesAt: null }),
    ).toBe('has_allergies');
    expect(
      deriveAllergyState({
        activeAllergyCount: 2,
        noKnownAllergiesAt: CONFIRMED_AT,
      }),
    ).toBe('has_allergies');
  });

  it('is not_assessed when every allergy was taken off the list and none was confirmed since', () => {
    expect(
      deriveAllergyState({ activeAllergyCount: 0, noKnownAllergiesAt: null }),
    ).toBe('not_assessed');
  });
});
