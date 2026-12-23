import type { CalendarState } from './model';

export const demoCalendar: CalendarState = { date: '2024-02-29', edge: 'left' };

const englishMonths = [
  'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
  'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER',
] as const;
const chineseMonths = [
  '一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月',
] as const;
export const weekdays = ['一', '二', '三', '四', '五', '六', '日'] as const;
const monthLengths = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const leapYear = (year: number) => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
const monthLength = (year: number, month: number) => monthLengths[month - 1] + Number(month === 2 && leapYear(year));

export interface CivilDate {
  year: number;
  yearLabel: string;
  month: number;
  monthEnglish: string;
  monthChinese: string;
  day: number;
  dayLabel: string;
  weekday: number;
  weekdayLabel: string;
  days: number;
  firstWeekday: number;
  rows: number;
}

export function civilDate(value: string): CivilDate | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  if (!match) return undefined;
  const [year, month, day] = match.slice(1).map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > monthLength(year, month)) return undefined;

  // 0001-01-01 was Monday in the proleptic Gregorian calendar.
  const years = year - 1;
  let elapsed = years * 365 + Math.floor(years / 4) - Math.floor(years / 100) + Math.floor(years / 400);
  for (let index = 1; index < month; index++) elapsed += monthLength(year, index);
  const firstWeekday = elapsed % 7;
  const weekday = (firstWeekday + day - 1) % 7;
  const days = monthLength(year, month);
  return {
    year, yearLabel: match[1], month, monthEnglish: englishMonths[month - 1], monthChinese: chineseMonths[month - 1],
    day, dayLabel: match[3], weekday, weekdayLabel: `星期${weekdays[weekday]}`,
    days, firstWeekday, rows: Math.ceil((firstWeekday + days) / 7),
  };
}

export const isCivilDate = (value: string) => civilDate(value) !== undefined;
