import { describe, expect, it } from 'vitest';
import { ALARM_SOUNDS, findAlarmSound } from './workout-timer-sounds.js';

describe('휴식 종료 알림음', () => {
    it('5가지이고 id와 이름이 겹치지 않는다', () => {
        expect(ALARM_SOUNDS).toHaveLength(5);
        expect(new Set(ALARM_SOUNDS.map(sound => sound.id)).size).toBe(5);
        expect(new Set(ALARM_SOUNDS.map(sound => sound.name)).size).toBe(5);
    });
    it('재생 정리(3.5초) 전에 끝나고 음이 겹쳐 찢어지지 않는다', () => {
        for (const { notes } of ALARM_SOUNDS) {
            const sorted = [...notes].sort((a, b) => a.at - b.at);
            sorted.forEach((note, i) => { if (i) expect(note.at).toBeGreaterThanOrEqual(sorted[i - 1].at + sorted[i - 1].length - 1e-9); });
            expect(sorted.at(-1).at + sorted.at(-1).length).toBeLessThanOrEqual(3.3);
        }
    });
    it('고른 적이 없거나 모르는 값이면 기본음을 쓴다', () => {
        expect(findAlarmSound(null).id).toBe('beep');
        expect(findAlarmSound('없는소리').id).toBe('beep');
        expect(findAlarmSound('siren').id).toBe('beep'); // 뺀 소리를 골라 둔 사람
        expect(findAlarmSound('buzzer').id).toBe('buzzer');
    });
});
