import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { escapeHTML } from './student-workspace-logic.js';
import { normalizeSet, moveButtons } from './sets.js';
import { savedSetsHTML } from './saved-sets.js';

// 수강생은 본인 메모·기록에 아무 글자나 저장할 수 있다. 코치 화면이 그걸 코드로 실행하면 안 된다.
// 실제 모듈의 렌더 함수를 실행하고 DOM/Firestore 경계만 모의한다. 운영 접근 없음.
const TAG = '<img src=x onerror=alert(1)>';
const EVIL = `${TAG}"'\`\${alert(2)}\\');alert(3)//</textarea>`;

function load(file, nodes, extra) {
    const context = vm.createContext({
        console, window: {}, firebaseInitialized: true, debounce: fn => fn,
        document: { getElementById: id => nodes[id] || null, addEventListener() {}, querySelector: () => null },
        ...extra,
    });
    const source = readFileSync(new URL(file, import.meta.url), 'utf8')
        .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
    vm.runInContext(source, context);
    return { context, run: code => vm.runInContext(code, context) };
}
function expectInert(html) {
    expect(html).toContain(escapeHTML(TAG));       // 글자로는 그대로 보인다
    expect(html).not.toContain('<img');
    expect(html).not.toContain('</textarea>"');
    // 저장된 문자열은 인라인 핸들러 안에 하나도 들어가지 않는다
    const handlers = [...html.matchAll(/ on\w+="([^"]*)"/g)].map(m => m[1]);
    handlers.forEach(h => expect(h).not.toMatch(/alert|&#39;|&lt;/));
    return handlers;
}
const doc = data => ({ id: EVIL, data: () => data });
const snapshot = docs => ({ empty: !docs.length, size: docs.length, forEach: fn => docs.forEach(fn) });
const evilRecord = {
    userName: EVIL, exercise: EVIL, memo: EVIL, date: '2026-12-22', feedback: EVIL,
    sets: [{ intensity: { value: EVIL, unit: EVIL }, reps: { value: EVIL, unit: EVIL } }, { intensity: { value: '1', unit: 'kg' }, reps: { value: '1', unit: '초 x 회', count: EVIL } }],
};

describe('저장된 메모·기록이 코드로 실행되지 않는다', () => {
    it('코치 화면: 코치 메모·수강생 메모·코멘트', async () => {
        const section = { innerHTML: '' };
        const h = load('./coach.js', { coachPinnedMemosSection: section }, {
            state: { selectedStudents: [EVIL], allStudents: [EVIL] }, db: {},
            getStudentColor: () => '#fff', formatDate: () => '',
        });
        h.context.evil = EVIL;
        h.run(`loadPinnedMemosForSelectedStudents = async () => {}; updateStudentQuickNav = () => {};
            coachPinnedMemosCache = { [evil]: [{ id: evil, exercise: evil, memo: evil }] };
            studentPinnedMemosCache = { [evil]: [{ exercise: evil, memo: evil, coachComment: evil }] };`);
        await h.run('renderPinnedMemosForCoach()');
        const handlers = expectInert(section.innerHTML);
        // 메모 수정은 원문 그대로(따옴표·백틱·줄바꿈 포함)를 받아야 한다
        expect(handlers).toContain('editCoachMemo(this.dataset.student, this.dataset.memoId, this.dataset.memo)');
        expect(section.innerHTML).toContain(`data-memo="${escapeHTML(EVIL)}"`);
    });

    it('코치 화면: 전체 기록 카드', async () => {
        const list = { innerHTML: '' };
        let emit;
        const query = { where: () => query, orderBy: () => query, limit: () => query, onSnapshot: fn => { emit = fn; return () => {}; } };
        const h = load('./coach.js', { allRecordsList: list }, {
            state: { selectedStudents: [EVIL], allStudents: [EVIL], recordsFilter: 'all' }, db: { collection: () => query }, savedSetsHTML,
            getStudentColor: () => '#fff', getStudentBadgeColor: () => '#fff', getStudentTextColor: () => '#000', formatDate: () => '',
        });
        await h.run('loadAllRecords()');
        const docs = [doc(evilRecord), doc({ userName: EVIL, exercise: EVIL, date: '2026-12-22', weight: EVIL, reps: EVIL, sets: EVIL })];
        emit(snapshot(docs));
        expectInert(list.innerHTML);
    });

    it('코치 고정 메모 대시보드', async () => {
        const section = { innerHTML: '' };
        const h = load('./records.js', { coachPinnedMemosSection: section, coachPinnedMemosDashboard: section, coachPinnedMemosDisplay: section }, {
            state: { selectedStudents: [EVIL], isCoach: true }, escapeHTML,
            db: { collection: () => ({ get: async () => snapshot([doc({ userName: EVIL, memos: [{ exercise: EVIL, memo: EVIL }, { exercise: '메모 없음' }] })]) }) },
        });
        h.context.document.getElementById = () => section;
        await h.run('displayCoachPinnedMemosOnDashboard()');
        expectInert(section.innerHTML);
    });

    it('기록 수정 창의 세트 값', () => {
        const container = { innerHTML: '' };
        const h = load('./records.js', { editSetsContainer: container }, {
            state: { editingSets: structuredClone(evilRecord.sets) }, escapeHTML, normalizeSet, moveButtons, isFreeformIntensity: () => false,
        });
        h.run('renderEditSets()');
        expectInert(container.innerHTML);
    });

    it('인라인 핸들러에 저장된 값을 문자열로 끼워 넣지 않는다', () => {
        for (const file of ['./coach.js', './records.js']) {
            const source = readFileSync(new URL(file, import.meta.url), 'utf8');
            const quoted = [...source.matchAll(/on(?:click|change|input)="[^"]*'\$\{([^}]*)\}/g)].map(m => m[1])
                .filter(value => !['d', 'dayLabel', 'MORE_OPTION'].includes(value)); // 요일·상수
            expect(quoted).toEqual([]);
        }
    });
});
