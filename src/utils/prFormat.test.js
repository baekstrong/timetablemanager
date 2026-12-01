import { describe, it, expect } from 'vitest';
import { unbeatenRecordNotice } from './prFormat';

const entry = { prType: 'weightThenReps', intensity: { value: '8', unit: 'kg' }, reps: { value: '70', unit: '회' } };
const best = { prType: 'weightThenReps', intensity: { value: '8', unit: 'kg' }, reps: { value: '100', unit: '회' }, date: '2026-08-19' };

describe('최고 기록 미달 안내', () => {
    it('낮은 기록이면 저장됐다는 안내와 두 기록을 보여준다', () => {
        expect(unbeatenRecordNotice({ updated: false, best }, entry)).toMatchObject({
            title: '최고 기록보다 낮아요', current: '8kg × 70회', best: '8kg × 100회', bestDate: '2026-08-19',
            message: expect.stringContaining('저장됐어요'),
        });
    });
    it('같은 기록이면 같다고 안내한다', () => {
        expect(unbeatenRecordNotice({ updated: false, best }, { ...entry, reps: { value: '100.0' } }).title).toBe('최고 기록과 같아요');
    });
    it('1RM은 중량, 시간은 초로 비교한다', () => {
        expect(unbeatenRecordNotice({ updated: false, best: { intensity: { value: '100', unit: 'kg' }, reps: { value: '1' } } },
            { prType: 'oneRM', intensity: { value: '90', unit: 'kg' }, reps: { value: '1' } }))
            .toMatchObject({ title: '최고 기록보다 낮아요', current: '90kg', best: '100kg' });
        expect(unbeatenRecordNotice({ updated: false, best: { reps: { value: '90' } } }, { prType: 'timeHold', reps: { value: '60' } }).best).toBe('90초');
    });
    it('신기록·첫 기록에는 뜨지 않는다', () => {
        expect(unbeatenRecordNotice({ updated: true, best }, entry)).toBeNull();
        expect(unbeatenRecordNotice({ updated: true, best: null }, entry)).toBeNull();
    });
});
