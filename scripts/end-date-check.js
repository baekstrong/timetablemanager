// 저장된 종료일이 결석·홀딩·휴일을 반영한 값보다 짧거나 다음 등록과 겹치는 수강생을 찾는다(계산만, 쓰기 없음).
import {
    calculateEndDateWithHolidays, getStudentField, isHolidayDate, parseHoldingStatus, parseSheetDate,
} from '../src/services/googleSheetsService';
import { contractCalculationBase } from '../src/utils/contractChange';
import { parseAbsenceDatesFromNotes } from '../src/services/holidayEndDateDelta.js';

const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const day = value => new Date(`${value}T00:00:00`);
const datesBetween = (start, end) => {
    const dates = [];
    for (let d = day(start); iso(d) <= end && dates.length < 120; d.setDate(d.getDate() + 1)) dates.push(iso(d));
    return dates;
};

/** 시트 한 탭의 값(A:R) → 시간표가 살아 있는 등록 목록 */
export function registrationsFromSheet(sheet, values = []) {
    const headers = values[1] || [];
    return values.slice(2).map((row, i) => {
        const student = Object.fromEntries(headers.map((h, col) => [h, row[col] ?? '']));
        return {
            sheet, rowNumber: i + 3, student,
            name: String(getStudentField(student, '이름') || '').trim(),
            schedule: String(getStudentField(student, '요일 및 시간') || '').trim(),
            start: parseSheetDate(getStudentField(student, '시작날짜')),
            end: parseSheetDate(getStudentField(student, '종료날짜')),
        };
    }).filter(r => r.name && r.schedule && r.start && r.end);
}

function expectedEnd(reg, { holidays, holdings, makeups }) {
    const start = iso(reg.start), end = iso(reg.end);
    const holding = parseHoldingStatus(getStudentField(reg.student, '홀딩 사용여부'));
    const absences = parseAbsenceDatesFromNotes(getStudentField(reg.student, '특이사항') || '');
    const ranges = holdings
        .filter(h => h.studentName === reg.name && h.status === 'active' && h.startDate <= end && h.endDate >= start)
        .map(h => [h.startDate, h.endDate]);
    const holdStart = parseSheetDate(getStudentField(reg.student, '홀딩 시작일'));
    const holdEnd = parseSheetDate(getStudentField(reg.student, '홀딩 종료일'));
    if (holding.isCurrentlyUsed && holdStart && holdEnd) ranges.push([iso(holdStart), iso(holdEnd)]);

    const base = contractCalculationBase(reg.student, getStudentField);
    const from = base?.from || start;
    // 휴일 수업을 보강한 만큼은 휴일에 이미 1회를 쓴 것으로 센다
    const usedHolidays = new Set(makeups
        .filter(m => m.studentName === reg.name && m.status !== 'cancelled')
        .map(m => m.originalClass?.date)
        .filter(d => d && d >= from && d <= end && reg.schedule.includes('일월화수목금토'[day(d).getDay()]) && isHolidayDate(day(d), holidays)));
    const total = (parseInt(getStudentField(reg.student, '주횟수')) || 2) * 4 * holding.months
        - (base?.consumed || 0) - (base?.reserved || 0) - usedHolidays.size;
    const result = calculateEndDateWithHolidays(day(from), total, reg.schedule, holidays,
        [...absences, ...ranges.flatMap(([a, b]) => datesBetween(a, b))]);
    return { expected: result && iso(result), absences: absences.filter(d => d >= start), held: ranges.length };
}

/**
 * @returns {{short: Array, overlap: Array, other: Array}} short = 결석이 있는데 짧음, overlap = 다음 등록과 겹침,
 * other = 결석과 무관하게 계산과 다름(손으로 조정했을 수 있음)
 */
export function checkEndDates(registrations, { holidays = [], holdings = [], makeups = [], today }) {
    const since = day(today);
    since.setDate(since.getDate() - 60);
    const byName = Map.groupBy ? Map.groupBy(registrations, r => r.name)
        : registrations.reduce((map, r) => map.set(r.name, [...(map.get(r.name) || []), r]), new Map());
    const result = { short: [], overlap: [], other: [] };
    for (const [name, list] of byName) {
        list.sort((a, b) => a.start - b.start);
        list.forEach((reg, i) => {
            if (reg.end < since) return;
            const stored = iso(reg.end);
            const { expected, absences, held } = expectedEnd(reg, { holidays, holdings, makeups });
            const row = {
                name, sheet: reg.sheet, rowNumber: reg.rowNumber, schedule: reg.schedule, start: iso(reg.start),
                stored, expected, absences, held, ended: stored < today,
            };
            const next = list[i + 1];
            if (next && next.start <= reg.end) result.overlap.push({ ...row, nextStart: iso(next.start), nextRow: next.rowNumber, nextSheet: next.sheet });
            if (!expected || expected === stored) return;
            (absences.length && expected > stored ? result.short : result.other).push(row);
        });
    }
    return result;
}
