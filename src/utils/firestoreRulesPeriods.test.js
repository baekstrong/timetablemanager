import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { PERIODS } from '../data/mockData';

// 규칙은 앱 코드를 가져올 수 없어 교시 시작 시각을 따로 적어 둔다. 다르면 보강 대기 정리가 틀린 시각에 허용된다.
it('Firestore 규칙의 교시 시작 시각이 PERIODS와 같다', () => {
    const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
    const map = rules.match(/let minutes = (\{[^}]+\})/)[1].replaceAll("'", '"');
    expect(JSON.parse(map)).toEqual(Object.fromEntries(PERIODS.map(p => [String(p.id), p.startHour * 60 + p.startMinute])));
});
