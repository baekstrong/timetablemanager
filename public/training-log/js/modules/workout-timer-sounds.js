// 휴식 종료 알림음. 여러 명이 같이 운동해도 구분되도록 박자·음높이·음색을 모두 다르게 둔다.
// 작은 휴대폰 스피커에서도 들리게 800Hz 이상만 쓴다. 전체 길이는 3.3초를 넘기지 않는다.
const PEAK = 0.6; // 0.9에서 사용자 요청으로 낮춘 값
const repeat = (times, gap, notes) => Array.from({ length: times }, (_, i) => notes.map(note => ({ ...note, at: note.at + i * gap }))).flat();

// at·length: 초, fade: 종처럼 잦아듦, trill: 호루라기 떨림(Hz)
export const ALARM_SOUNDS = [
    { id: 'beep', name: '삐비비빅', notes: repeat(3, 1.05, [0, 0.16, 0.32, 0.48].map(at => ({ at, length: 0.11, freq: 2400, type: 'square' }))) },
    { id: 'bell', name: '딩동', notes: repeat(3, 1.1, [{ at: 0, length: 0.45, freq: 1568, type: 'square', fade: true }, { at: 0.45, length: 0.6, freq: 1175, type: 'square', fade: true }]) },
    { id: 'buzzer', name: '경기 버저', notes: repeat(3, 1.1, [{ at: 0, length: 0.8, freq: 820, type: 'sawtooth' }]) },
    { id: 'melody', name: '도미솔도', notes: repeat(3, 1.1, [1047, 1319, 1568, 2093].map((freq, i) => ({ at: i * 0.15, length: i === 3 ? 0.4 : 0.13, freq, type: 'square' }))) },
    { id: 'whistle', name: '호루라기', notes: [[0, 0.3], [0.45, 0.3], [0.9, 1.1], [2.2, 1.0]].map(([at, length]) => ({ at, length, freq: 2900, type: 'triangle', trill: 28 })) },
];
export const findAlarmSound = id => ALARM_SOUNDS.find(sound => sound.id === id) || ALARM_SOUNDS[0];

export function scheduleAlarm(context, from, soundId) {
    const tones = [];
    for (const note of findAlarmSound(soundId).notes) {
        const at = from + note.at;
        const end = at + note.length;
        const tone = context.createOscillator();
        const gain = context.createGain();
        tone.type = note.type;
        tone.frequency.setValueAtTime(note.freq, at);
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(PEAK, at + 0.005);
        if (note.fade) gain.gain.exponentialRampToValueAtTime(PEAK * 0.12, end - 0.01);
        else gain.gain.setValueAtTime(PEAK, end - 0.01);
        gain.gain.linearRampToValueAtTime(0, end);
        tone.connect(gain).connect(context.destination);
        tone.start(at);
        tone.stop(end + 0.01);
        tones.push(tone);
        if (note.trill) {
            const wobble = context.createOscillator();
            const depth = context.createGain();
            wobble.frequency.value = note.trill;
            depth.gain.value = 220;
            wobble.connect(depth).connect(tone.frequency);
            wobble.start(at);
            wobble.stop(end + 0.01);
            tones.push(wobble);
        }
    }
    return tones;
}

// 16비트 모노 WAV
export function toWav(samples, sampleRate) {
    const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
    const text = (at, value) => [...value].forEach((char, i) => view.setUint8(at + i, char.charCodeAt(0)));
    text(0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    text(8, 'WAVEfmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    text(36, 'data');
    view.setUint32(40, samples.length * 2, true);
    samples.forEach((value, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, value)) * 32767, true));
    return view.buffer;
}
// 소리를 미리 음원 파일로 만들어 둔다. 재생은 <audio>가 맡는다.
export async function renderAlarm(soundId) {
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const rate = 44100;
    const context = new Offline(1, rate * 3.45, rate);
    scheduleAlarm(context, 0.05, soundId);
    const buffer = await context.startRendering();
    return URL.createObjectURL(new Blob([toWav(buffer.getChannelData(0), rate)], { type: 'audio/wav' }));
}
