import { describe, expect, it } from 'vitest';
import { sentContractRows } from './sentContracts';

const at = (...args) => ({ toDate: () => new Date(...args) });
const now = new Date(2026, 11, 17, 21, 30);
const contract = (id, status, createdAt, agreedAt = null) => ({ id, studentName: `수강생 ${id}`, status, createdAt, agreedAt });

describe('보낸 재등록 계약서 표시', () => {
    it('동의 대기와 오늘 동의한 계약서를 최근에 보낸 순으로 보여준다', () => {
        const rows = sentContractRows([
            contract('A', 'agreed', at(2026, 11, 17, 21, 21), at(2026, 11, 17, 21, 22)),
            contract('B', 'pending', at(2026, 11, 17, 21, 23)),
        ], now);
        expect(rows.map(row => [row.name, row.sentText, row.statusText])).toEqual([
            ['수강생 B', '21:23 보냄', '동의 대기'],
            ['수강생 A', '21:21 보냄', '동의 완료 21:22'],
        ]);
    });
    it('오래된 동의 대기는 날짜와 함께 남기고, 지난 동의·취소한 계약서는 숨긴다', () => {
        const rows = sentContractRows([
            contract('A', 'pending', at(2026, 11, 3, 9, 5)),
            contract('B', 'agreed', at(2026, 11, 16, 9, 0), at(2026, 11, 16, 9, 1)),
            contract('C', 'cancelled', at(2026, 11, 17, 9, 0)),
        ], now);
        expect(rows).toEqual([{ id: 'A', name: '수강생 A', pending: true, sentText: '12/3 9:05 보냄', statusText: '동의 대기' }]);
    });
});
