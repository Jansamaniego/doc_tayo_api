import { formatClinicHoursLines } from './clinic-hours.js';

const block = (weekday: number, startsAt: string, endsAt: string) => {
  const toMinute = (clockTime: string) => {
    const [hours, minutes] = clockTime.split(':').map(Number);
    return hours! * 60 + minutes!;
  };
  return {
    weekday,
    startMinute: toMinute(startsAt),
    endMinute: toMinute(endsAt),
  };
};

describe('formatClinicHoursLines (plans/04-prescriptions P7)', () => {
  it('has no line without blocks', () => {
    expect(formatClinicHoursLines([])).toEqual([]);
  });

  it('groups days with the same hours and shortens runs of three or more days', () => {
    expect(
      formatClinicHoursLines([
        ...[1, 2, 3, 4, 5].flatMap((weekday) => [
          block(weekday, '13:00', '17:00'),
          block(weekday, '09:00', '12:00'),
        ]),
        block(6, '09:00', '12:00'),
      ]),
    ).toEqual([
      'Mon–Fri 9:00 AM–12:00 PM, 1:00 PM–5:00 PM',
      'Sat 9:00 AM–12:00 PM',
    ]);
  });

  it('lists days that are not consecutive, and two consecutive days, one by one', () => {
    expect(
      formatClinicHoursLines([
        block(5, '08:30', '11:30'),
        block(1, '08:30', '11:30'),
        block(3, '08:30', '11:30'),
        block(6, '14:00', '16:00'),
        block(7, '14:00', '16:00'),
      ]),
    ).toEqual(['Mon, Wed, Fri 8:30 AM–11:30 AM', 'Sat, Sun 2:00 PM–4:00 PM']);
  });

  it('writes noon, midnight and the end of the day in the 12-hour clock', () => {
    expect(
      formatClinicHoursLines([
        block(2, '00:00', '12:00'),
        block(4, '12:30', '24:00'),
      ]),
    ).toEqual(['Tue 12:00 AM–12:00 PM', 'Thu 12:30 PM–12:00 AM']);
  });
});
