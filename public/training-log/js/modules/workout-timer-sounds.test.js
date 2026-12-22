import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALARM_SOUNDS, findAlarmSound } from './workout-timer-sounds.js';

describe('휴식 종료 알림음', () => {
    it('id와 이름이 겹치지 않고 음원 파일이 모두 있다', () => {
        expect(new Set(ALARM_SOUNDS.map(sound => sound.id)).size).toBe(ALARM_SOUNDS.length);
        expect(new Set(ALARM_SOUNDS.map(sound => sound.name)).size).toBe(ALARM_SOUNDS.length);
        for (const { file } of ALARM_SOUNDS) expect(existsSync(new URL(`../../sounds/${file}`, import.meta.url))).toBe(true);
    });
    it('고른 적이 없거나 뺀 소리면 기본음을 쓴다', () => {
        for (const id of [null, 'bell', 'buzzer', 'melody', 'whistle']) expect(findAlarmSound(id).id).toBe('beep');
        for (const id of ['wood', 'elara', 'titan', 'marimba', 'drop', 'chime']) expect(findAlarmSound(id).id).toBe(id);
    });
});
