import { PERIODS } from '../data/mockData';

// 수업 시작 시각은 언제나 한국 시각이다. setHours로 만들면 폰의 현지 시각이 되어, 해외에 나간
// 수강생은 시차만큼 마감이 늦춰진다(2026-12-21 수강생52님: 2시간 느린 시간대로 추정, 마감 17분 뒤 홀딩 통과).
export function classStartAt(dateISO, periodId) {
    const period = PERIODS.find(item => item.id === Number(periodId));
    if (!period || !/^\d{4}-\d{2}-\d{2}$/.test(dateISO || '')) return null;
    const pad = value => String(value).padStart(2, '0');
    const start = new Date(`${dateISO}T${pad(period.startHour)}:${pad(period.startMinute)}:00+09:00`);
    return Number.isNaN(start.getTime()) ? null : start;
}
