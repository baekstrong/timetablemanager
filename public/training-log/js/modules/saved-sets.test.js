import { describe, expect, it } from 'vitest';
import { savedSetsHTML } from './saved-sets.js';

const set = (value, reps, unit = 'kg', repsUnit = '회', count) => ({ intensity: { value: String(value), unit }, reps: { value: String(reps), unit: repsUnit, ...(count ? { count } : {}) } });
const linesOf = html => [...html.matchAll(/<div class[^>]*>(.*?)<\/div>/g)].map(match => match[1]);
const lines = data => linesOf(savedSetsHTML(data).split('<div hidden>')[0]);

describe('저장된 세트 표시', () => {
    it('이어서 한 같은 세트를 한 줄로 묶는다', () => {
        expect(lines({ sets: [set(10, 10), set(10, 10), set(10, 10)] })).toEqual(['10kg 10회 3세트']);
        expect(lines({ sets: [set(10, 10), set(10, 10), set(8, 10), set(8, 10), set(8, 10)] })).toEqual(['10kg 10회 2세트', '8kg 10회 3세트']);
    });

    it('떨어져 있거나 횟수가 다르면 한 순서대로 따로 둔다', () => {
        expect(lines({ sets: [set(10, 10), set(8, 10), set(10, 10)] })).toEqual(['10kg 10회 1세트', '8kg 10회 1세트', '10kg 10회 1세트']);
        expect(lines({ sets: [set(10, 10), set(10, 8)] })).toEqual(['10kg 10회 1세트', '10kg 8회 1세트']);
    });

    it('맨몸·자율·시간 기록도 값이 모두 같을 때만 묶는다', () => {
        expect(lines({ sets: [set('맨몸', 12, '맨몸'), set('', 12, '맨몸')] })).toEqual(['맨몸 12회 2세트']);
        expect(lines({ sets: [set('빨간 밴드', 10, '자율'), set('', 10, '자율')] })).toEqual(['빨간 밴드 10회 1세트', '자율 10회 1세트']);
        expect(lines({ sets: [set(20, 30, 'kg', '초 x 회', '3'), set(20, 30, 'kg', '초 x 회', '3'), set(20, 30, 'kg', '초 x 회', '5')] }))
            .toEqual(['20kg 30초 × 3회 2세트', '20kg 30초 × 5회 1세트']);
    });

    it('예전 저장 형식도 같은 모양으로 보인다', () => {
        expect(lines({ sets: [{ weight: '10', reps: '10' }, { weight: 10, reps: 10 }] })).toEqual(['10kg 10회 2세트']);
        expect(lines({ weight: 40, reps: 5, sets: 3 })).toEqual(['40kg 5회 3세트']);
        expect(lines({})).toEqual([]);
    });

    it('묶인 세트가 있을 때만 자세히 보기로 세트별 표시를 펼친다', () => {
        const html = savedSetsHTML({ sets: [set(10, 10), set(10, 10), set(8, 10)] });
        expect(html).toContain('>자세히 보기</button>');
        expect(linesOf(html.split('<div hidden>')[1])).toEqual(['1세트: 10kg × 10회', '2세트: 10kg × 10회', '3세트: 8kg × 10회']);
        expect(savedSetsHTML({ sets: [set(10, 10), set(8, 10)] })).not.toContain('<button');
        expect(savedSetsHTML({ weight: 40, reps: 5, sets: 3 })).not.toContain('<button');
    });
});
