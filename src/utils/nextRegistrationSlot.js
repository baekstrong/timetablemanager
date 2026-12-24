// 다음(미리) 등록의 시간표가 지금 등록과 다를 때 한 칸의 상태 (2026-12-03 사용자 결정, 수강생50님 사례).
// 시간표 데이터는 이름당 현재 등록 1행 + 다음 등록 정보(_nextStartDate, _nextSchedule)만 가진다.
//   - 'reserved':  다음 등록 시작 전, 다음 등록에만 있는 칸 → 시작지연으로 보이고 자리도 찬 것으로 센다.
//   - 'moved-in':  다음 등록 시작 이후 날짜(앞 주 미리 보기), 다음 등록에만 있는 칸 → 정규로 표시.
//   - 'moved-out': 다음 등록 시작 이후 날짜, 지금 등록에만 있는 칸 → 빼야 한다.
import { parseScheduleString, parseSheetDate } from '../services/googleSheetsService';

const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function nextRegistrationSlotState({ currentSchedule, nextSchedule, nextStartDate, day, period, dateISO }) {
    if (!dateISO || !String(nextSchedule || '').trim()) return null;
    const start = parseSheetDate(nextStartDate);
    if (!start) return null;
    const has = text => parseScheduleString(text || '').some(s => s.day === day && s.period === period);
    const inCurrent = has(currentSchedule), inNext = has(nextSchedule);
    if (inCurrent === inNext) return null;
    if (dateISO < iso(start)) return inNext ? 'reserved' : null;
    return inNext ? 'moved-in' : 'moved-out';
}
