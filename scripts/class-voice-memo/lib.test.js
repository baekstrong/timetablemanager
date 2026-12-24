import { describe, expect, it } from 'vitest';
import { decideGroup, decideNames, groupByClass, nameCall, rebaseNote, tagNameCalls, tagSpeakers, dropRepeats, findNames, matchVoiceprints, parseRecordingStart, parseSrt, periodFor, renderLabeled, updateVoiceprints, voteNames, ymd , conversationWindows, renderForAnalysis, enforceWindows } from './lib.mjs';

describe('수업 음성 메모 lib', () => {
    it('음성 메모 파일명에서 시작 시각을 읽는다', () => {
        const d = parseRecordingStart('20261022 120128-3B605E49.m4a');
        expect(ymd(d)).toBe('2026-10-22');
        expect([d.getHours(), d.getMinutes()]).toEqual([12, 1]);
        expect(parseRecordingStart('새 녹음.m4a')).toBeNull();
    });

    it('녹음 시작 시각으로 교시를 정한다 (시작 15분 전~종료)', () => {
        const at = (h, m) => new Date(2026, 9, 22, h, m); // 10/22 목
        expect(periodFor(at(12, 1))).toBe(2);
        expect(periodFor(at(9, 45))).toBe(1);
        expect(periodFor(at(19, 40))).toBe(5); // 4교시 끝(19:30) 뒤, 5교시 15분 전 안
        expect(periodFor(at(9, 30))).toBeNull();
        expect(periodFor(at(14, 0))).toBeNull();
        expect(periodFor(new Date(2026, 9, 24, 12, 0))).toBeNull(); // 토요일
    });

    it('전화로 끊긴 같은 교시 녹음은 합쳐서 판단한다', () => {
        const at = (h, m) => new Date(2026, 9, 27, h, m); // 10/27 화
        const groups = groupByClass([
            { f: 'b', start: at(12, 33), period: 2, seconds: 3161 },
            { f: 'a', start: at(12, 0), period: 2, seconds: 1979 },
            { f: 'c', start: at(10, 0), period: 1, seconds: 2344 },
        ]);
        const p2 = groups.find(g => g.period === 2);
        expect(p2.parts).toEqual(['a', 'b']);
        expect(decideGroup(p2, at(12, 40), 3600)).toBe('process');
        const p1 = groups.find(g => g.period === 1);
        expect(decideGroup(p1, at(11, 59), 3600)).toBe('wait');  // 11:30 종료 + 30분 전: 다음 조각 대기
        expect(decideGroup(p1, at(12, 0), 3600)).toBe('skip');
    });

    it('SRT를 읽고 줄마다 화자를 붙인다 (가장 오래 말한 화자 = 코치)', () => {
        const srt = '1\n00:00:00,000 --> 00:00:04,000\n엉덩이 뒤로 빼세요\n\n2\n00:00:04,500 --> 00:00:06,000\n여기가 아파요\n\n3\n00:00:06,000 --> 00:00:12,000\n그럼 박스 스쿼트로\n';
        const lines = parseSrt(srt);
        expect(lines[1]).toEqual({ start: 4.5, end: 6, text: '여기가 아파요' });
        const { coach, lines: tagged } = tagSpeakers(lines, [3, 1, 3]);
        expect(coach).toBe(3);
        expect(renderLabeled(tagged, coach, new Map())).toBe('[코치] 엉덩이 뒤로 빼세요\n[다른 사람1] 여기가 아파요\n[코치] 그럼 박스 스쿼트로');
    });

    it('이름을 찾는다: 정확히, 잘못 들은 한 글자, 이름+호칭 — 호칭 자체는 아님', () => {
        const roster = ['신예나', '김소율', '김다인'];
        expect(findNames('신예라 선생님 이름 한번 언급해 놓고', roster)).toEqual(['신예나']);
        expect(findNames('소율 선생님 반복수 몇 개였죠', roster)).toEqual(['김소율']);
        expect(findNames('김다솔이 엉덩이 더', roster)).toEqual(['김다인']);
        expect(findNames('김선생님 이거 해보세요', roster)).toEqual([]);
    });

    it('코치가 이름을 부르고 대답한 목소리에 표 → 2표면 확정, 1표면 추정', () => {
        const roster = ['김소율', '임채원'];
        const L = (start, speaker, text) => ({ start, end: start + 2, speaker, text });
        const lines = [
            L(0, 0, '김소율 선생님 몇 개 했어요?'), L(3, 5, '여덟 개요'),
            L(10, 0, '소율 선생님 손목 보세요'), L(13, 0, '이렇게'), L(15, 5, '네'),
            L(30, 0, '임채원 선생님 신발 벗고'), L(33, 7, '맨발로요?'),
            L(60, 0, '김소율'), L(90, 7, '늦은 대답'), // 12초 지나면 표 없음
        ];
        const named = decideNames(voteNames(lines, 0, roster));
        expect(named.get(5)).toEqual({ name: '김소율', votes: 2, sure: true });
        expect(named.get(7)).toEqual({ name: '임채원', votes: 1, sure: false });
        expect(renderLabeled(lines.slice(0, 2), 0, named)).toBe('[코치] 김소율 선생님 몇 개 했어요?\n[김소율] 여덟 개요');
    });

    it('성문: 확정된 목소리만 저장, 다음 수업에서 이름 없는 목소리를 비슷한 성문으로 추정', () => {
        const named = new Map([[5, { name: '김소율', votes: 2, sure: true }], [7, { name: '임채원', votes: 1, sure: false }]]);
        const vp = updateVoiceprints({}, { 5: [1, 0, 0], 7: [0, 1, 0] }, named, '2026-10-22');
        expect(Object.keys(vp)).toEqual(['김소율']); // 추정(1표)은 저장 안 함
        const next = matchVoiceprints({ 2: [0.95, 0.1, 0], 3: [0, 0, 1] }, vp, new Map(), ['김소율', '임채원']);
        expect(next.get(2)).toMatchObject({ name: '김소율', byVoice: true });
        expect(next.has(3)).toBe(false); // 비슷한 성문 없음
        expect(renderLabeled([{ speaker: 2, text: '네' }], 0, next)).toBe('[김소율?] 네');
        expect(matchVoiceprints({ 2: [0.95, 0.1, 0] }, vp, new Map(), ['임채원']).size).toBe(0); // 오늘 명단에 없으면 안 씀
    });

    it('호명 표시: 잘못 들린 이름도 자모가 가까우면 맞추고, 애매하면 고르지 않는다 (10/22 5교시 실제 사례)', () => {
        const R = ['한지완', '정민서', '정태우', '오주언', '박도윤'];
        expect(nameCall('박도영 선생님이 헤일로', R)).toEqual({ name: '박도윤' });
        expect(nameCall('박노은 선생님', R)).toEqual({ name: '박도윤' });
        expect(nameCall('윤민산 선생님', R)).toEqual({ name: '정민서' });
        expect(nameCall('지완 씨도 그거 할까요', R)).toEqual({ name: '한지완' });
        expect(nameCall('주원씨 무게 가볍죠', R).ambiguous.sort()).toEqual(['오주언', '한지완']);
        expect(nameCall('박채연 선생님꺼', R)).toBeNull(); // 너무 다르면 아무도 아님
        expect(nameCall('정선생님 이거', R)).toBeNull(); // 호칭은 이름이 아님
        expect(tagNameCalls('박도연 선생님 어깨 돌리기\n네', R)).toBe('박도연 선생님 어깨 돌리기 ⟪호명: 박도윤⟫\n네');
    });

    it('미처리 제안을 최신 메모에 다시 얹는다 (앞 수업 저장분을 지우지 않음)', () => {
        const base = 'A문제 -> 처방1\nB문제 -> 처방';
        const proposed = 'A문제 -> 처방2\nB문제 -> 처방\nC문제 -> 새 처방'; // A 고침 + C 추가
        const current = 'A문제 -> 처방1\nB문제 -> 처방\n앞 수업에서 저장한 줄'; // 그사이 다른 제안이 저장됨
        expect(rebaseNote(base, proposed, current)).toBe('B문제 -> 처방\n앞 수업에서 저장한 줄\nA문제 -> 처방2\nC문제 -> 새 처방');
        expect(rebaseNote(base, proposed, base)).toBe(proposed); // 안 바뀌었으면 그대로
        expect(rebaseNote(undefined, proposed, current)).toBe(proposed); // 예전 제안(base 없음)은 그대로
    });

    it('연속 반복 줄만 지운다', () => {
        expect(dropRepeats('가\n가\n가\n나\n\n가')).toBe('가\n나\n가');
    });

    it('세 글자 + 호칭은 한 글자쯤 틀려도 맞춘다, 후보가 비슷하면 고르지 않는다 (11/16 4교시 실제 사례)', () => {
        const roster = ['문하준', '배유진', '조나영', '윤가은'];
        expect(nameCall('윤가람 선생님 너무 힘든 거 아니에요?', roster)).toEqual({ name: '윤가은' });
        expect(nameCall('윤가람 너무 힘든 거 아니에요?', roster)).toBe(null);           // 호칭 없으면 그대로 엄격
        expect(nameCall('윤가람 선생님', [...roster, '윤가한'])).toEqual({ ambiguous: ['윤가한', '윤가은'] });
        expect(nameCall('그러니까 선생님 대단해요', roster)).toBe(null);
    });

    describe('대화 구간 (A에게 한 말이 B 메모로 가지 않게, 2026-11-16)', () => {
        const roster = ['윤가은', '문하준', '배유진'];
        const L = (start, speaker, text) => ({ start, end: start + 2, speaker, text });
        const lines = [
            L(-40, 0, '다들 스윙 준비하세요'),                 // L1 호명 30초보다 앞
            L(10, 0, '윤가은 선생님 처음에 힘이 안 들어가죠?'),   // L2 호명
            L(13, 5, '네 좀 그래요'),                          // L3 상대 목소리
            L(16, 0, '첫 개는 힘을 빼세요'),                      // L4
            L(20, 7, '선생님 저 무릎이 아파요'),                  // L5 다른 목소리 → 끊김
            L(23, 0, '그럼 박스 스쿼트로 바꿔요'),                // L6 호명 없는 구간
            L(200, 0, '문하준 선생님 많이 늘었네요'),             // L7
            L(203, 0, '힘을 빼야 돼요'),                          // L8
            L(400, 0, '이건 아까 그 얘기'),                       // L9 2분 넘음 → 끊김
        ];

        it('목소리 구분이 있으면 다른 목소리가 끼어드는 곳에서 끊는다', () => {
            const { owner } = conversationWindows(lines, roster, 0);
            expect(owner).toEqual([null, '윤가은', '윤가은', '윤가은', null, null, '문하준', '문하준', null]);
        });

        it('목소리 구분이 없으면 다른 호명·2분 경과에서 끊는다', () => {
            const { owner } = conversationWindows(lines.map(l => ({ ...l, speaker: null })), roster, null);
            expect(owner.slice(0, 6)).toEqual([null, '윤가은', '윤가은', '윤가은', '윤가은', '윤가은']);
            expect(owner[8]).toBe(null);
        });

        it('분석용 받아쓰기에 줄 번호·목소리·구간 구분선을 붙인다', () => {
            const text = renderForAnalysis(lines, 0, conversationWindows(lines, roster, 0));
            expect(text).toContain('──── 윤가은님과의 대화 ────\nL2 00:10 [코치] 윤가은 선생님 처음에 힘이 안 들어가죠? ⟪호명: 윤가은⟫\nL3 00:13 [목소리1] 네 좀 그래요');
            expect(text).toContain('──── 호명 없는 구간 (누구 얘기인지 모름) ────\nL5 00:20 [목소리2] 선생님 저 무릎이 아파요');
        });

        it('근거 줄이 그 사람 구간 밖인 항목은 ❓로 보내고, 메모는 바꿀 줄만 적용한다', () => {
            const w = conversationWindows(lines, roster, 0);
            const parsed = { students: [{
                name: '윤가은',
                coachNote: { changes: [
                    { line: '스윙 첫 개 힘 과다 -> 첫 개는 힘 빼기', replaces: '스윙 힘 들어감 -> (처방 미정)', refs: ['L2', 'L4'] },
                    { line: '무릎 통증 -> 박스 스쿼트', replaces: null, refs: ['L5', 'L6'] }, // 다른 사람 말
                ] },
                checklist: [
                    { exercise: '케틀벨 스윙', text: '첫 개는 힘 빼기', refs: ['L4'] },
                    { exercise: '스쿼트', text: '박스 스쿼트로', refs: [] },               // 근거 없음
                ],
            }], uncertain: [] };
            const out = enforceWindows(parsed, { lines, ...w, names: roster, baseNotes: { 윤가은: '어깨 조심\n스윙 힘 들어감 -> (처방 미정)' } });
            expect(out.students).toHaveLength(1);
            const s = out.students[0];
            expect(s.coachNote).toEqual({ proposed: '어깨 조심\n스윙 첫 개 힘 과다 -> 첫 개는 힘 빼기', removed: ['스윙 힘 들어감 -> (처방 미정)'] });
            expect(s.checklist.map(c => c.text)).toEqual(['첫 개는 힘 빼기']);
            expect(s.evidence[0]).toBe('L2 윤가은 선생님 처음에 힘이 안 들어가죠?');
            expect(out.uncertain.map(u => u.line)).toEqual(['스쿼트 — 박스 스쿼트로', '무릎 통증 -> 박스 스쿼트']);
            expect(out.uncertain[1].candidates).toEqual(['윤가은']);
        });
    });
});
