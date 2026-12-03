import { describe, it, expect } from 'vitest';
import { computeSlotOccupancy, getPendingNamesForSlot } from './slotOccupancy';

// 테스트용 최소 파서 ("월5화5" → [{day:'월',period:5},...])
const parse = (s) => {
    const out = [];
    const chars = String(s || '').replace(/\s/g, '');
    let i = 0;
    while (i < chars.length) {
        const day = chars[i];
        if ('월화수목금'.includes(day)) {
            i++;
            let n = '';
            while (i < chars.length && /\d/.test(chars[i])) n += chars[i++];
            if (n) out.push({ day, period: parseInt(n) });
        } else i++;
    }
    return out;
};

const s = (name, schedule, extra = {}) => ({ 이름: name, '요일 및 시간': schedule, ...extra });

describe('computeSlotOccupancy', () => {
    it('같은 슬롯 학생 수를 이름 기준으로 센다', () => {
        const occ = computeSlotOccupancy([s('가', '월5'), s('나', '월5'), s('나', '월5')], [], parse);
        expect(occ['월-5']).toBe(2); // '나' 중복 1명 처리
    });

    it('pending 신규 신청도 카운트에 포함한다', () => {
        const occ = computeSlotOccupancy(
            [s('가', '월5')],
            [{ name: '신규', requestedSlots: [{ day: '월', period: 5 }] }],
            parse
        );
        expect(occ['월-5']).toBe(2);
    });

    // 2026-12-03: 미리 등록한 다음 시간표 칸(시작지연)도 찬 자리로 센다. 현재 칸도 그대로 센다.
    it('다음 등록 시간표 칸과 현재 칸을 모두 센다', () => {
        const students = [
            s('가', '월5'), s('나', '월5'), s('다', '월5'),
            s('라', '월5'), s('마', '월5'), s('바', '월5'), // 월5에 이미 6명
            s('X', '화5', { _nextSchedule: '월5' }),        // 화5 활성이지만 다음 달 월5로 이동
        ];
        const occ = computeSlotOccupancy(students, [], parse);
        expect(occ['월-5']).toBe(7); // 다음 등록 칸(시작지연)도 찬 자리
        expect(occ['화-5']).toBe(1); // 현재 활성 슬롯도 그대로
    });

    it('현재와 다음 시간표에 같은 칸이 있으면 한 번만 센다', () => {
        const occ = computeSlotOccupancy([s('가', '화4목4', { _nextSchedule: '월4목4' })], [], parse);
        expect(occ['목-4']).toBe(1);
        expect(occ['월-4']).toBe(1);
        expect(occ['화-4']).toBe(1);
    });

    it('현재 시간표만 있으면 해당 슬롯에서 센다', () => {
        const occ = computeSlotOccupancy([s('가', '화5')], [], parse);
        expect(occ['화-5']).toBe(1);
    });
});


describe('getPendingNamesForSlot', () => {
    it('교시의 숫자/문자 타입과 중복 신청을 처리하고 다른 상태·슬롯은 제외한다', () => {
        const registrations = [
            { name: '신청자', status: 'pending', requestedSlots: [{ day: '화', period: '2' }] },
            { name: '신청자', status: 'pending', requestedSlots: [{ day: '화', period: 2 }] },
            { name: '승인됨', status: 'approved', requestedSlots: [{ day: '화', period: 2 }] },
            { name: '만석대기', status: 'waitlist', requestedSlots: [{ day: '화', period: 2 }] },
            { name: '다른칸', requestedSlots: [{ day: '수', period: 4 }] },
            { name: '', requestedSlots: [{ day: '화', period: 2 }] },
        ];
        expect(getPendingNamesForSlot(registrations, '화', 2)).toEqual(['신청자']);
        expect(getPendingNamesForSlot([], '화', 2)).toEqual([]);
    });
});
