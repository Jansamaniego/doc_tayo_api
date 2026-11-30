import type { FieldErrorCode } from '../../../common/errors/error-codes.js';

/**
 * Typing-error limits for vital signs (plans/04 §7.6; to be confirmed by a
 * clinician, Q8 item 2). They refuse slips, not unusual patients. The
 * migration's check constraints hold the same numbers.
 */
export const VITAL_SIGN_LIMITS = {
  systolicMmhg: { min: 40, max: 300 },
  diastolicMmhg: { min: 20, max: 200 },
  heartRateBpm: { min: 20, max: 250 },
  respiratoryRate: { min: 4, max: 80 },
  temperatureC: { min: 30, max: 45 },
  oxygenSaturationPct: { min: 50, max: 100 },
  weightKg: { min: 0.3, max: 400 },
  heightCm: { min: 20, max: 260 },
} as const;

export type VitalSignField = keyof typeof VITAL_SIGN_LIMITS;
export type VitalSignMeasurements = {
  [field in VitalSignField]?: number | null;
};

export interface VitalSignProblem {
  field: VitalSignField | 'measurements' | 'measuredAt';
  code: FieldErrorCode;
}

/** How far back a measurement may be dated: the morning's intake before a late start. */
const MAX_MEASURED_BEFORE_START_MS = 24 * 60 * 60 * 1000;

const hasValue = (value: number | null | undefined): value is number =>
  value !== null && value !== undefined;

/** What is wrong with a measurement set, if anything (the first problem only). */
export function findVitalSignsProblem(
  measurements: VitalSignMeasurements,
): VitalSignProblem | undefined {
  const measuredFields = (
    Object.keys(VITAL_SIGN_LIMITS) as VitalSignField[]
  ).filter((field) => hasValue(measurements[field]));
  if (measuredFields.length === 0) {
    return { field: 'measurements', code: 'REQUIRED' };
  }
  for (const field of measuredFields) {
    const value = measurements[field]!;
    const { min, max } = VITAL_SIGN_LIMITS[field];
    if (value < min || value > max) return { field, code: 'OUT_OF_RANGE' };
  }
  const { systolicMmhg, diastolicMmhg } = measurements;
  if (hasValue(systolicMmhg) && !hasValue(diastolicMmhg)) {
    return { field: 'diastolicMmhg', code: 'REQUIRED' };
  }
  if (!hasValue(systolicMmhg) && hasValue(diastolicMmhg)) {
    return { field: 'systolicMmhg', code: 'REQUIRED' };
  }
  if (
    hasValue(systolicMmhg) &&
    hasValue(diastolicMmhg) &&
    systolicMmhg <= diastolicMmhg
  ) {
    return { field: 'diastolicMmhg', code: 'INVALID_VALUE' };
  }
  return undefined;
}

/** Not in the future, and not more than 24 hours before the consultation started. */
export function findMeasuredAtProblem({
  measuredAt,
  startedAt,
  now,
}: {
  measuredAt: Date;
  startedAt: Date;
  now: Date;
}): VitalSignProblem | undefined {
  const isTooEarly =
    startedAt.getTime() - measuredAt.getTime() > MAX_MEASURED_BEFORE_START_MS;
  if (measuredAt > now || isTooEarly) {
    return { field: 'measuredAt', code: 'OUT_OF_RANGE' };
  }
  return undefined;
}

/** kg / m², to one decimal; computed for the answer, never stored. */
export function computeBodyMassIndex({
  weightKg,
  heightCm,
}: {
  weightKg?: number | null;
  heightCm?: number | null;
}): number | null {
  if (!hasValue(weightKg) || !hasValue(heightCm)) return null;
  const heightMetres = heightCm / 100;
  return Math.round((weightKg / (heightMetres * heightMetres)) * 10) / 10;
}
