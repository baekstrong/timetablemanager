import { expect, it } from 'vitest';
import { mergeRegistrationPage } from '../../vite-registration-page.js';
import { publicRequests } from './publicRequests.js';

const page = name => `<html><head><script type="module" crossorigin src="/a/${name}.js"></script>\n<link rel="modulepreload" crossorigin href="/a/shared.js">\n<link rel="stylesheet" crossorigin href="/a/${name}.css">\n<link rel="manifest" href="./m.json"></head><body><div id="root"></div></body></html>`;
const html = mergeRegistrationPage(page('index-abc'), page('register-abc'), publicRequests({ projectId: 'p', sheetsUrl: 'https://f/sheets' }));
// 브라우저처럼 합쳐진 스크립트를 실행해 어떤 태그가 쓰이는지 본다
function open(search) {
    const written = []; const root = {}; const fetched = [];
    const window = {};
    for (const [, code] of html.matchAll(/<script>(.*?)<\/script>/gs)) {
        new Function('location', 'document', 'window', 'fetch', 'setTimeout', code)({ search }, { write: text => written.push(text), getElementById: () => root }, window,
            async url => { fetched.push(url); return { ok: true, json: async () => ({}) }; }, () => {});
    }
    return { written: written.join(''), root, fetched, window };
}
it('신청 링크는 신청 화면 파일만 받고 첫 조회를 바로 시작한다', () => {
    const { written, root, fetched, window } = open('?register=true');
    expect(written).toContain('register-abc.js'); expect(written).toContain('register-abc.css'); expect(written).not.toContain('index-abc');
    expect(root.innerHTML).toContain('신규 수강 신청');
    expect(fetched).toHaveLength(4); expect(fetched).toContain('https://f/sheets/occupancy');
    expect(Object.keys(window.__registrationPrefetch)).toEqual(['months', 'entrances', 'disabled', 'occupancy']);
});
it('그 밖의 주소는 앱 본체만 받고 신청용 조회를 하지 않는다', () => {
    const { written, root, fetched } = open('?post=1');
    expect(written).toContain('index-abc.js'); expect(written).not.toContain('register-abc');
    expect(root.innerHTML).toBeUndefined(); expect(fetched).toEqual([]);
    expect(html).toContain('rel="manifest"');
});
it('새 버전 확인이 읽는 진입 파일은 앱 본체다', () => {
    expect(html.match(/a\/index-[^."'\s]+\.js/)[0]).toBe('a/index-abc.js');
});
