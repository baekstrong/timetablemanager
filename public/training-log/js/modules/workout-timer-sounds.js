// 휴식 종료 알림음. 소리를 늘리려면 sounds/에 3.5초 이내 음원을 넣고 이 표에 한 줄 추가한다.
export const ALARM_SOUNDS = [
    { id: 'beep', name: '삐비비빅', file: 'beep.m4a' },
    { id: 'wood', name: '우드블록', file: 'wood.m4a' },
    { id: 'elara', name: '엘라라', file: 'elara.m4a' }, // 안드로이드 공개 음원 — sounds/NOTICE.txt
    { id: 'titan', name: '타이탄', file: 'titan.m4a' },
    { id: 'marimba', name: '마림바', file: 'marimba.m4a' },
    { id: 'drop', name: '물방울', file: 'drop.m4a' },
    { id: 'chime', name: '맑은 종', file: 'chime.m4a' },
];
// 고른 적이 없거나 없어진 소리를 골라 둔 사람은 첫 번째 소리를 쓴다.
export const findAlarmSound = id => ALARM_SOUNDS.find(sound => sound.id === id) || ALARM_SOUNDS[0];

// 미리 받아 둔다 — 휴식이 끝나는 순간 네트워크가 느려도 바로 울려야 한다.
export const alarmFile = soundId => new URL(`../../sounds/${findAlarmSound(soundId).file}`, import.meta.url).href;
export async function loadAlarm(soundId) {
    const response = await fetch(alarmFile(soundId));
    if (!response.ok) throw new Error(`알림음을 받지 못했습니다 (${response.status})`);
    return URL.createObjectURL(new Blob([await response.arrayBuffer()], { type: 'audio/mp4' }));
}
