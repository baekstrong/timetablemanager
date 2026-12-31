// 신규 수강 신청(?register=true)을 처음 여는 휴대폰에서 첫 화면부터 제출까지 단계별 대기 시간을 잰다.
// 운영 서버·운영 데이터는 쓰지 않는다. 실제 빌드를 실제 주소로 열되 모든 요청을 이 컴퓨터의 가짜 서버로 돌리고,
// Firestore는 에뮬레이터 + 저장소 규칙을 쓴다(제출도 에뮬레이터에만 저장).
//
// 사용법(자바·playwright 필요):
//   npx --yes firebase-tools@14 emulators:exec --only firestore --project demo-strength "node scripts/measure-registration.mjs"
//   옵션: --app=폴더(다른 버전의 저장소 폴더. node_modules 필요)  --runs=3  --shot=폴더(단계별 화면 사진)
//
// 가정: 서버 함수는 CLAUDE.md의 실측(쉬던 중 3.7초, 평소 0.73초), 문자 발송 0.6초. 연결 맺기(DNS·TLS)와 Firestore 처리 시간은 없다.
// 그래서 절대 시간이 아니라 전후 비교에 쓴다.
import { createRequire } from 'node:module';
import { createHash, X509Certificate } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const option = (name, fallback) => process.argv.find(arg => arg.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const RUNS = Number(option('runs', 3));
const SHOT = option('shot');
const HOST = 'baekstrong.github.io';
const FUNCTIONS = 'strengthschool.netlify.app';
const PROJECT = 'demo-strength';
const EMULATOR = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const PROFILES = [
    { name: '5G급(지연 60ms·20Mbps·CPU 2배 느림)', latency: 60, down: 2_500_000, up: 1_000_000, cpu: 2 },
    { name: '느린 통신(지연 150ms·1.6Mbps·CPU 4배 느림)', latency: 150, down: 200_000, up: 90_000, cpu: 4 },
];
const SERVER = { wake: 2970, sheets: 580, sms: 600, preflight: 20 };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

const month = new Date(Date.now() + 9 * 3600_000 + 32 * 86400_000).toISOString().slice(0, 7);
const encode = value => typeof value === 'boolean' ? { booleanValue: value } : typeof value === 'number' ? { integerValue: String(value) } : { stringValue: value };
async function seed() {
    const root = `projects/${PROJECT}/databases/(default)/documents`;
    const docs = {
        [`recruitmentMonths/${month}`]: { month, status: 'open', notice: '', inquiryPhone: '' },
        'entranceClasses/measure-class': { date: `${month}-20`, time: '10:00', endTime: '13:00', description: '', isActive: true, maxCapacity: 6, currentCount: 1 },
        'disabledClasses/measure': { key: '수-1' },
        'registrationFAQ/measure': { question: '주차가 되나요?', answer: '가상 답변', isActive: true, order: 1 },
    };
    const reply = await fetch(`http://${EMULATOR}/v1/${root}:commit`, { method: 'POST', headers: { Authorization: 'Bearer owner' }, body: JSON.stringify({
        writes: Object.entries(docs).map(([name, data]) => ({ update: { name: `${root}/${name}`, fields: Object.fromEntries(Object.entries(data).map(([key, value]) => [key, encode(value)])) } })) }) });
    if (!reply.ok) throw new Error(`에뮬레이터 자료 준비 실패: ${await reply.text()}`);
}
async function savedRegistrations() {
    const reply = await fetch(`http://${EMULATOR}/v1/projects/${PROJECT}/databases/(default)/documents/newStudentRegistrations?pageSize=300`, { headers: { Authorization: 'Bearer owner' } });
    return ((await reply.json()).documents || []).length;
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'measure-registration-'));
function build() {
    const outDir = path.join(work, 'dist');
    execFileSync('npx', ['vite', 'build', '--outDir', outDir, '--logLevel', 'error'], { cwd: option('app', process.cwd()), stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env,
        VITE_FIREBASE_API_KEY: 'measure-only-key', VITE_FIREBASE_AUTH_DOMAIN: `${PROJECT}.firebaseapp.com`, VITE_FIREBASE_PROJECT_ID: PROJECT, VITE_FIREBASE_APP_ID: '1:1:web:1',
        VITE_FUNCTIONS_URL: `https://${FUNCTIONS}/.netlify/functions/sheets` } });
    const files = new Map();
    const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', png: 'image/png' };
    for (const name of fs.readdirSync(outDir, { recursive: true })) {
        const full = path.join(outDir, name);
        if (fs.statSync(full).isDirectory()) continue;
        const type = types[name.split('.').pop()];
        const text = type && !type.startsWith('image');
        files.set(`/timetablemanager/${name}`, { type: type || 'application/octet-stream', text, body: text ? zlib.gzipSync(fs.readFileSync(full)) : fs.readFileSync(full) });
    }
    files.set('/timetablemanager/', files.get('/timetablemanager/index.html'));
    return files;
}

function startServer(files, key, cert) {
    const state = { latency: 0, cold: true, warm: new Set(), waking: new Map(), bytes: 0 };
    const wake = async name => { // 쉬던 함수는 처음 한 번 깨어날 때까지 기다린다
        if (!state.cold || state.warm.has(name)) return;
        if (!state.waking.has(name)) state.waking.set(name, sleep(SERVER.wake).then(() => state.warm.add(name)));
        await state.waking.get(name);
    };
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'Authorization, Content-Type', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-max-age': '86400' };
    const server = http2.createSecureServer({ key, cert, allowHTTP1: true }, async (request, response) => {
        const url = new URL(request.url, `https://${request.headers[':authority'] || request.headers.host}`);
        const json = value => { response.writeHead(200, { ...cors, 'content-type': 'application/json' }); response.end(JSON.stringify(value)); };
        if (request.method === 'OPTIONS') await sleep(state.latency); // 크롬의 느린 통신 흉내는 사전 확인 요청에 적용되지 않는다
        if (url.host === HOST) {
            const file = files.get(decodeURIComponent(url.pathname));
            if (!file) { response.writeHead(404); return response.end(); }
            state.bytes += file.body.length;
            response.writeHead(200, { 'content-type': file.type, 'cache-control': 'max-age=600', ...(file.text ? { 'content-encoding': 'gzip' } : {}) });
            return response.end(file.body);
        }
        if (url.host === 'firestore.googleapis.com') {
            const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => !name.startsWith(':') && name !== 'connection'));
            const upstream = http.request(`http://${EMULATOR}${request.url}`, { method: request.method, agent: false, headers: { ...headers, host: EMULATOR } }, reply => {
                const { connection, 'transfer-encoding': encoding, 'keep-alive': keepAlive, ...rest } = reply.headers;
                response.writeHead(reply.statusCode, rest); reply.pipe(response);
            });
            upstream.on('error', () => response.destroy?.());
            response.on('close', () => upstream.destroy());
            return request.pipe(upstream);
        }
        if (url.host === FUNCTIONS) {
            const [name, action] = url.pathname.replace('/.netlify/functions/', '').split('/');
            await wake(name);
            if (request.method === 'OPTIONS') { await sleep(SERVER.preflight); response.writeHead(200, cors); return response.end(); }
            await sleep(name === 'sheets' ? SERVER.sheets : action === 'settings' ? 20 : SERVER.sms);
            if (action === 'occupancy') return json({ success: true, occupancy: { '월-4': 7, '화-1': 3 } });
            if (action === 'settings') return json({ success: true, settings: { coachPhone: '01000000000' } });
            return json({ success: true, studentSMS: true, coachSMS: true });
        }
        // 실제 크기(압축)와 같은 빈 파일: 글꼴 목록 70KB, 구글 로그인 107KB
        if (url.host === 'fonts.googleapis.com') { response.writeHead(200, { ...cors, 'content-type': 'text/css' }); return response.end(`/*${'x'.repeat(70_000)}*/`); }
        if (url.host === 'accounts.google.com') { response.writeHead(200, { 'content-type': 'text/javascript' }); return response.end(`/*${'x'.repeat(107_000)}*/`); }
        response.writeHead(404, cors); response.end();
    });
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, state, port: server.address().port })));
}

async function measureOnce(browser, state, profile, cold, shot) {
    Object.assign(state, { latency: profile.latency, cold, warm: new Set(), waking: new Map(), bytes: 0 });
    const { viewport, userAgent, isMobile, hasTouch } = devices['iPhone 14'];
    const context = await browser.newContext({ viewport, userAgent, isMobile, hasTouch, locale: 'ko-KR', timezoneId: 'Asia/Seoul', serviceWorkers: 'block' });
    try {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        page.on('dialog', dialog => { errors.push(dialog.message()); dialog.dismiss(); });
        const cdp = await context.newCDPSession(page);
        await cdp.send('Network.enable');
        await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: profile.latency, downloadThroughput: profile.down, uploadThroughput: profile.up });
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });
        const result = {};
        // 버튼을 누른 순간부터 조건이 화면에 나타날 때까지. 조건 확인도 페이지 안에서 매 프레임 한다.
        const after = (label, press, seen) => page.evaluate(([pressSource, seenSource]) => new Promise((resolve, reject) => {
            const [pressIt, isSeen] = [pressSource, seenSource].map(source => (0, eval)(`(${source})`));
            const start = performance.now();
            pressIt();
            const check = () => isSeen() ? resolve(performance.now() - start) : performance.now() - start > 20000 ? reject(new Error('20초 안에 안 뜸')) : requestAnimationFrame(check);
            requestAnimationFrame(check);
        }), [press.toString(), seen.toString()]).then(async ms => { result[label] = ms; if (shot) await page.screenshot({ path: path.join(shot, `${label.replace(/[^가-힣0-9]+/g, '-')}.png`) }); });
        await page.addInitScript(() => {
            window.pressButton = text => [...document.querySelectorAll('button')].find(item => item.textContent.includes(text) && !item.disabled).click();
            window.hasButton = text => [...document.querySelectorAll('button')].some(item => item.textContent.includes(text) && !item.disabled);
            const check = () => {
                if (document.querySelector('.reg-title')) window.__title ??= performance.now();
                if (window.hasButton('수강 신청하기')) window.__ready ??= performance.now();
                else requestAnimationFrame(check);
            };
            requestAnimationFrame(check);
        });
        await page.goto(`https://${HOST}/timetablemanager/?register=true`, { waitUntil: 'commit' });
        await page.waitForFunction(() => window.__ready, null, { timeout: 30000 });
        Object.assign(result, await page.evaluate(() => ({ '1 링크 열기 → 제목 보임': window.__title, '2 링크 열기 → 신청 버튼 켜짐': window.__ready })));
        result.KB = state.bytes / 1024;
        if (shot) await page.screenshot({ path: path.join(shot, '1-첫화면.png') });
        await sleep(3000); // 신청자가 읽는 시간
        await after('3 신청하기 누름 → 다음 화면', () => window.pressButton('수강 신청하기'), () => document.querySelector('.reg-freq-card'));
        await after('4 다음 화면 → 시간표 보임', () => {}, () => document.querySelector('.reg-grid-cell'));
        await page.evaluate(() => document.querySelector('button.reg-freq-card').click());
        await sleep(200);
        const cells = await page.$$eval('.reg-grid-cell', items => items.map(item => item.textContent.trim()));
        if (cells[0 * 5 + 2] !== '-' || cells[1] !== '4석') throw new Error(`시간표 내용이 다릅니다: ${cells.slice(0, 5)}`);
        const frequency = await page.evaluate(() => Number(document.querySelector('.reg-freq-card.selected').textContent.match(/\d/)[0]));
        for (const index of [1, 3, 4].slice(0, frequency)) { await page.evaluate(i => document.querySelectorAll('.reg-grid-cell')[i].click(), index); await sleep(50); }
        await page.evaluate(() => window.pressButton('다음'));
        await page.fill('input[placeholder="이름을 입력하세요"]', '가상신청자');
        const phone = page.locator('input[placeholder="0000"]');
        await phone.nth(0).fill('0000'); await phone.nth(1).fill('0000');
        await page.evaluate(() => window.pressButton('여'));
        await page.fill('input[placeholder^="처음"]', '처음');
        await after('5 다음 누름 → 입학반 보임', () => window.pressButton('다음'), () => document.querySelector('.reg-entrance-card') && !document.querySelector('.reg-body').textContent.includes('확인중'));
        await page.evaluate(() => document.querySelector('.reg-entrance-card').click());
        await sleep(500);
        await page.evaluate(() => window.pressButton('다음')); await sleep(300);
        await page.evaluate(() => document.querySelector('.reg-payment-card').click()); await sleep(100);
        await page.evaluate(() => window.pressButton('다음')); await sleep(300);
        await after('6 다음 누름 → 확인·질문 보임', () => window.pressButton('다음'), () => document.querySelector('.reg-faq-item'));
        await sleep(1000);
        const before = await savedRegistrations();
        await after('7 등록하기 누름 → 완료 화면', () => window.pressButton('등록하기'), () => document.querySelector('.reg-success'));
        if (await savedRegistrations() !== before + 1) throw new Error('완료 화면이 떴는데 신청이 한 건 저장되지 않았습니다.');
        if (errors.length) throw new Error(`화면 오류: ${errors[0]}`);
        return result;
    } finally { await context.close(); }
}

try {
    await seed();
    const files = build();
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', path.join(work, 'key.pem'), '-out', path.join(work, 'cert.pem')], { stdio: 'ignore' });
    const [key, cert] = ['key.pem', 'cert.pem'].map(name => fs.readFileSync(path.join(work, name)));
    const spki = createHash('sha256').update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
    const { server, state, port } = await startServer(files, key, cert);
    const browser = await chromium.launch({
        env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !/proxy/i.test(name))),
        args: [`--host-resolver-rules=MAP * 127.0.0.1:${port}`, '--no-proxy-server', `--ignore-certificate-errors-spki-list=${spki}`] });
    try {
        for (const profile of PROFILES) for (const cold of [false, true]) {
            const results = [];
            for (let i = 0; i < RUNS; i++) results.push(await measureOnce(browser, state, profile, cold, !i && cold && profile === PROFILES[0] && SHOT));
            console.log(`\n■ ${profile.name} · 서버가 ${cold ? '쉬던 중' : '깨어 있음'} · 버튼이 켜질 때까지 받은 앱 파일 ${Math.round(median(results.map(item => item.KB)))}KB`);
            for (const label of Object.keys(results[0]).filter(name => /^\d/.test(name)).sort()) console.log(`  ${label}: ${(median(results.map(item => item[label])) / 1000).toFixed(2)}초 (${results.map(item => (item[label] / 1000).toFixed(2)).join(', ')})`);
        }
    } finally { await browser.close(); server.close(); }
} finally { fs.rmSync(work, { recursive: true, force: true }); }
process.exit();
