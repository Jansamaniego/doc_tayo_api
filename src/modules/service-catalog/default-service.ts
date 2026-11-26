/**
 * Every clinic starts with this service, without a fixed price: onboarding
 * creates it. The `services` migration repeats the values for clinics that
 * existed before it.
 */
export const DEFAULT_SERVICE = {
  name: 'General consultation',
  defaultDurationMinutes: 30,
} as const;
