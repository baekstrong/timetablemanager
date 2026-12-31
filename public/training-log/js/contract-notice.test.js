import { beforeEach, expect, it, vi } from 'vitest';

let elements;
let emit;
let sync;
const element = () => {
    const node = { style: {}, children: [], listeners: {}, setAttribute() {}, append(...items) { node.children.push(...items); },
        addEventListener(type, fn) { node.listeners[type] = fn; }, remove() { elements = elements.filter(item => item !== node); } };
    return node;
};
const unsubscribe = vi.fn();
const query = { where: () => query, onSnapshot: (options, next) => { emit = next; return unsubscribe; } };
const db = { collection: vi.fn(() => query) };
const snapshot = (ids, fromCache = false) => ({ metadata: { fromCache }, docs: ids.map(id => ({ id })) });
const notice = () => elements.find(item => item.id === 'contractNotice');
const buttons = () => notice().children[1].children;

beforeEach(async () => {
    elements = [];
    vi.clearAllMocks();
    vi.resetModules();
    const saved = new Map();
    vi.stubGlobal('sessionStorage', { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) });
    vi.stubGlobal('document', { getElementById: id => elements.find(item => item.id === id) || null,
        createElement: element, body: { append: item => elements.push(item) } });
    vi.stubGlobal('window', { bottomNavNavigate: vi.fn() });
    ({ syncContractNotice: sync } = await import('./contract-notice.js'));
    sync(db, '수강생');
});

it('계약서가 도착하면 바로 뜨고 동의·취소되면 사라진다', () => {
    emit(snapshot([]));
    expect(notice()).toBeUndefined();
    emit(snapshot(['c1']));
    expect(notice()).toBeDefined();
    emit(snapshot([]));
    expect(notice()).toBeUndefined();
});
it('기기에 남은 옛 결과만으로는 띄우지 않는다', () => {
    emit(snapshot(['c1'], true));
    expect(notice()).toBeUndefined();
});
it('나중에를 누르면 그 계약서만 숨기고 메인 앱과 같은 값에 기억한다', () => {
    emit(snapshot(['c1']));
    buttons()[0].listeners.click();
    emit(snapshot(['c1']));
    expect(notice()).toBeUndefined();
    expect(sessionStorage.getItem('contract_notice_session')).toBe('["c1"]');
    emit(snapshot(['c1', 'c2']));
    expect(notice()).toBeDefined();
});
it('확인하기는 메인 앱의 계약서 화면으로 간다', () => {
    emit(snapshot(['c1']));
    buttons()[1].listeners.click();
    expect(window.bottomNavNavigate).toHaveBeenCalledWith('contractView');
});
it('로그아웃하거나 코치면 구독을 끊는다', () => {
    emit(snapshot(['c1']));
    sync(db, null);
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(notice()).toBeUndefined();
});
