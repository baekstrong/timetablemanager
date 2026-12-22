import { describe, expect, it } from 'vitest';
import { completeSet, createSession, skipRest } from '../../public/training-log/js/modules/workout-timer-logic.js';
import { describeWorkoutTimer, openWorkoutTimer, readWorkoutTimer } from './workoutTimerResume';

const T = 1_000_000;
const today = '2026-12-22';
const start = () => createSession({ date: today, exercise: '스쿼트', sets: [{ intensity: { value: '60', unit: 'kg' }, reps: { value: '5', unit: '회' } }], restSec: 120 }, T);
const memory = () => { const map = new Map(); return { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value) }; };

describe('진행 중인 운동 타이머 이어하기', () => {
    it('본인 것만 찾고 펼친 상태로 연다', () => {
        const storage = memory();
        openWorkoutTimer('김수강', { ...completeSet(start(), T), minimized: true }, storage);
        expect(readWorkoutTimer('김수강', today, storage)).toMatchObject({ exercise: '스쿼트', done: 1, minimized: false });
        expect(readWorkoutTimer('다른사람', today, storage)).toBeNull();
    });
    it('깨진 값이나 저장소 오류는 없는 것으로 본다', () => {
        expect(readWorkoutTimer('김수강', today, { getItem: () => '{깨짐' })).toBeNull();
        expect(readWorkoutTimer('김수강', today, { getItem: () => { throw new Error('차단'); } })).toBeNull();
    });
    it('지금 상태를 한 줄로 알려준다', () => {
        const one = completeSet(start(), T);
        expect(describeWorkoutTimer(start(), today, T)).toBe('1세트 할 차례');
        expect(describeWorkoutTimer(one, today, T + 50000)).toBe('1세트 완료 · 휴식 1:10');
        expect(describeWorkoutTimer(one, today, T + 130000)).toBe('1세트 완료 · 2세트 할 차례');
        expect(describeWorkoutTimer(skipRest(one, T), '2026-12-23', T)).toBe('12/22 · 1세트 저장 전');
    });
});
