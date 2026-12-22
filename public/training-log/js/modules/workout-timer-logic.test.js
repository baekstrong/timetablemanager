import { describe, expect, it } from 'vitest';
import { adjustRest, clampRest, completeSet, createSession, editIndex, fillBlankSets, formatClock, formatRest, phaseOf, restoreSession, shouldAlarm, skipRest, undoSet } from './workout-timer-logic.js';

const T = 1_000_000;
const set = value => ({ intensity: { value, unit: 'kg' }, reps: { value: '8', unit: '회' } });
const start = (count = 3) => createSession({ date: '2026-12-22', exercise: '스쿼트', sets: Array.from({ length: count }, () => set('80')), restSec: 120 }, T);

describe('workout timer', () => {
    it('counts sets and rests between them, but not after the last one', () => {
        let session = start(2);
        expect(phaseOf(session, T)).toBe('work');
        session = completeSet(session, T);
        expect([session.done, phaseOf(session, T), session.restEndAt]).toEqual([1, 'rest', T + 120000]);
        session = completeSet(skipRest(session, T + 5000), T + 6000);
        expect([session.done, phaseOf(session, T + 6000), session.restEndAt, shouldAlarm(session, T + 9e6)]).toEqual([2, 'finished', null, false]);
        expect(completeSet(session, T + 7000)).toBe(session);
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
        expect(restoreSession(session, '2026-12-22')).toBe(session);
        expect(restoreSession(session, '2026-12-23')).toBe(session);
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
