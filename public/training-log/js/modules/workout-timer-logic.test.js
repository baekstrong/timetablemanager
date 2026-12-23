import { describe, expect, it } from 'vitest';
import { adjustRest, blankIntensityIndex, changeIntensityUnit, changeRest, clampRest, completeSet, createSession, editIndex, editSet, fillBlankSets, fillFollowing, formatClock, formatRest, phaseOf, progressText, restoreSession, setDots, shouldAlarm, skipRest, trimBlankTail, undoSet } from './workout-timer-logic.js';

const T = 1_000_000;
const set = value => ({ intensity: { value, unit: 'kg' }, reps: { value: '8', unit: '회' } });
const start = (count = 3) => createSession({ date: '2026-12-22', exercise: '스쿼트', sets: Array.from({ length: count }, () => set('80')), restSec: 120 }, T);

describe('workout timer', () => {
    it('keeps counting past the sets that were typed in', () => {
        let session = start(1);
        expect(phaseOf(session, T)).toBe('work');
        for (let i = 1; i <= 7; i++) {
            session = completeSet(session, T);
            expect([session.done, session.sets.length, phaseOf(session, T), session.restEndAt]).toEqual([i, i + 1, 'rest', T + 120000]);
            session = skipRest(session, T);
        }
        expect(session.sets.every(s => s.intensity.value === '80')).toBe(true);
    });
    it('follows typed sets first and can stop before they run out', () => {
        const typed = createSession({ date: '2026-12-22', exercise: '스쿼트', sets: ['60', '70', '80'].map(set), restSec: 120 }, T);
        const two = completeSet(completeSet(typed, T), T);
        expect(two.sets.slice(0, two.done).map(s => s.intensity.value)).toEqual(['60', '70']);
        const four = completeSet(completeSet(two, T), T);
        expect(four.sets.slice(0, four.done).map(s => s.intensity.value)).toEqual(['60', '70', '80', '80']);
        expect(undoSet(four, T).sets).toHaveLength(4);
        expect(undoSet(two, T).sets).toHaveLength(3);
    });
    it('carries a corrected weight to a copied next set, not to a typed one', () => {
        const copied = editSet(completeSet(start(1), T), 0, { ...set('75'), reps: { value: '5', unit: '회' } });
        expect(copied.sets.map(s => `${s.intensity.value}x${s.reps.value}`)).toEqual(['75x5', '75x8']);
        expect(editSet(completeSet(start(3), T), 0, set('75')).sets.map(s => s.intensity.value)).toEqual(['75', '80', '80']);
        expect(editSet(start(1), 0, set('75')).sets).toEqual([set('75')]);
        // 더 앞의 세트로 돌아가 고치면 그 세트만 바뀐다
        const three = completeSet(completeSet(completeSet(start(1), T), T), T);
        expect(editSet(three, 0, set('60'))).toMatchObject({ done: 3, restEndAt: three.restEndAt, sets: ['60', '80', '80', '80'].map(set) });
    });
    it('switches a bodyweight timer to kg for the remaining sets', () => {
        const body = { intensity: { value: '맨몸', unit: '맨몸' }, reps: { value: '1', unit: '회' } };
        const session = createSession({ date: '2026-12-23', exercise: '복압', sets: Array.from({ length: 3 }, () => structuredClone(body)), restSec: 60 }, T);
        const switched = changeIntensityUnit(session, 0, 'kg');
        expect(blankIntensityIndex(switched, 1)).toBe(0); // 값을 적기 전에는 완료할 수 없다
        const filled = fillFollowing(editSet(switched, 0, { ...body, intensity: { value: '0.5', unit: 'kg' } }));
        expect(filled.sets.map(s => `${s.intensity.value}${s.intensity.unit}`)).toEqual(['0.5kg', '0.5kg', '0.5kg']);
        expect(blankIntensityIndex(filled, 3)).toBe(-1);
        // 이미 한 세트와 강도가 다르던 세트는 그대로 둔다
        const later = changeIntensityUnit(completeSet(session, T), 1, 'kg');
        expect(later.sets.map(s => s.intensity.unit)).toEqual(['맨몸', 'kg', 'kg']);
        expect(fillFollowing(later).sets[1].intensity.value).toBe('');
        expect(changeIntensityUnit(createSession({ ...session, sets: ['60', '70'].map(set) }, T), 0, '맨몸').sets[1]).toEqual(set('70'));
    });
    it('changes the rest time for this rest and the following ones', () => {
        const resting = completeSet(start(), T); // 120초 휴식
        const longer = changeRest(resting, 180, T + 30000);
        expect([longer.restSec, longer.restEndAt]).toEqual([180, T + 180000]);
        expect(completeSet(longer, T + 200000).restEndAt).toBe(T + 200000 + 180000);
        const shorter = changeRest(resting, 60, T + 90000); // 이미 더 쉬었으면 바로 끝난다
        expect([phaseOf(shorter, T + 90000), shouldAlarm(shorter, T + 90000)]).toEqual(['work', true]);
        const working = changeRest(start(), 90, T);
        expect([working.restSec, working.restEndAt]).toEqual([90, null]);
        const over = changeRest(resting, 180, T + 130000); // 이미 끝난 휴식은 되살리지 않는다
        expect(over.restEndAt).toBe(resting.restEndAt);
    });
    it('treats the typed sets as the goal and marks extra sets', () => {
        const view = s => [setDots(s).join(' '), progressText(s)];
        let session = start(3);
        expect(view(session)).toEqual(['now todo todo', '목표 3세트']);
        session = completeSet(session, T);
        expect(view(session)).toEqual(['done now todo', '1 / 3세트 완료']);
        session = completeSet(completeSet(session, T), T);
        expect(view(session)).toEqual(['done done done', '목표 3세트 완료!']);
        session = completeSet(completeSet(session, T), T);
        expect(view(session)).toEqual(['done done done over over', '5세트 완료 · 목표보다 +2']);
        expect(setDots(undoSet(undoSet(undoSet(session, T), T), T))).toEqual(['done', 'done', 'now']);
        expect(view(start(1))).toEqual(['now', '첫 세트']); // 1세트만 적으면 목표 없음
        expect(view(completeSet(start(1), T))).toEqual(['done now', '1세트 완료']);
    });
    it('ignores untouched rows after the last typed set', () => {
        const blank = { intensity: { value: '', unit: 'kg' }, reps: { value: '', unit: '회' } };
        const body = { intensity: { value: '맨몸', unit: '맨몸' }, reps: { value: '', unit: '회' } };
        const weightOnly = { ...blank, intensity: { value: '90', unit: 'kg' } };
        expect(trimBlankTail([set('80'), blank, body])).toHaveLength(1);
        expect(trimBlankTail([set('80'), blank, weightOnly])).toHaveLength(3);
        expect(trimBlankTail([blank])).toEqual([]);
    });
    it('uses the end time, so time away from the screen is counted', () => {
        const session = completeSet(start(), T);
        expect(formatClock(session.restEndAt - (T + 50000))).toBe('1:10');
        expect(shouldAlarm(session, T + 119999)).toBe(false);
        expect(shouldAlarm(session, T + 120000)).toBe(true);
        expect(phaseOf(session, T + 500000)).toBe('work');
        expect(shouldAlarm({ ...session, alarmed: true }, T + 500000)).toBe(false);
        expect(shouldAlarm(skipRest(session, T), T + 500000)).toBe(false);
    });
    it('adjusts only a running rest and never before now', () => {
        const session = completeSet(start(), T);
        expect(adjustRest(session, 15, T).restEndAt).toBe(T + 135000);
        const ended = adjustRest(session, -15, T + 110000);
        expect(ended.restEndAt).toBe(T + 110000);
        expect(shouldAlarm(ended, T + 110000)).toBe(true);
        expect(adjustRest(session, 15, T + 130000)).toBe(session);
    });
    it('undoes a set and edits the right one', () => {
        const session = completeSet(start(), T);
        expect(editIndex(session, T)).toBe(0);
        expect(editIndex(session, T + 130000)).toBe(1);
        expect(undoSet(session, T)).toMatchObject({ done: 0, restEndAt: null });
        const fresh = start();
        expect(undoSet(fresh, T)).toBe(fresh);
    });
    it('restores progress but drops broken or untouched old sessions', () => {
        const session = completeSet(start(), T);
        expect(restoreSession(session, '2026-12-22')).toEqual(session);
        expect(restoreSession(session, '2026-12-23')).toEqual(session);
        const old = { ...session, done: 3, planned: undefined }; // 이전 버전에서 저장 대기 중이던 운동
        expect(restoreSession(old, '2026-12-22')).toMatchObject({ done: 3, planned: 3, sets: { length: 4 } });
        expect(restoreSession(start(), '2026-12-23')).toBeNull();
        expect(restoreSession({ ...session, done: 9 }, '2026-12-22')).toBeNull();
        expect(restoreSession({ ...session, sets: [] }, '2026-12-22')).toBeNull();
        expect(restoreSession(null, '2026-12-22')).toBeNull();
    });
    it('fills blank sets from the previous set only', () => {
        const blank = { intensity: { value: '', unit: 'kg' }, reps: { value: '', unit: '회' } };
        expect(fillBlankSets([set('80'), blank, { ...set('70') }, blank]).map(s => `${s.intensity.value}x${s.reps.value}`)).toEqual(['80x8', '80x8', '70x8', '70x8']);
        const heavier = { intensity: { value: '90', unit: 'kg' }, reps: { value: '', unit: '회' } };
        expect(fillBlankSets([set('80'), heavier])[1]).toEqual(set('90'));
        const body = { intensity: { value: '맨몸', unit: '맨몸' }, reps: { value: '30', unit: '초 x 회', count: '3' } };
        expect(fillBlankSets([body, blank])[1]).toEqual(body);
        expect(fillBlankSets([blank, set('80')])[0]).toBe(blank);
    });
    it('normalizes and formats rest time', () => {
        expect([clampRest('90'), clampRest(3), clampRest(99999), clampRest(''), clampRest('abc')]).toEqual([90, 10, 1800, 120, 120]);
        expect([formatRest(90), formatRest(120), formatRest(45)]).toEqual(['1분 30초', '2분', '45초']);
        expect([formatClock(0), formatClock(-500), formatClock(59001)]).toEqual(['0:00', '0:00', '1:00']);
    });
});
