// 앱을 완전히 닫았다가 켰을 때 첫 화면이 보일 때까지를 단계별로 잰다(수강생 '내 수업' / 코치 '오늘').
// 첫 화면이 뜬 뒤 시간표·훈련일지로 넘어갈 때도 잰다(누른 순간부터 내용이 보일 때까지).
// 운영 서버·운영 데이터는 쓰지 않는다. 실제 빌드를 실제 주소로 열되 모든 요청을 이 컴퓨터의 가짜 서버로 돌리고,
// Firestore는 에뮬레이터 + 저장소 규칙을 그대로 쓴다. 수강생은 모두 `가상회원NN`이다.
//
// 사용법(자바와 playwright 필요. 클라우드 작업 환경에는 둘 다 있고, 없는 컴퓨터에서는 `npm i --no-save playwright && npx playwright install chromium`. 약 1분 30초):
//   npx --yes firebase-tools@14 emulators:exec --only firestore --project demo-strength "node scripts/measure-startup.mjs"
//   옵션: --pool=shared|new(서버가 바쁠 때의 가정, 아래 runFunction 설명)  --runs=3  --only=student,coach,student-makeup,coach-schedule,student-log,coach-log  --only-case=서버깨움,서버대기,새배포  --wait=25(초)  --trace(중앙값 실행의 요청 순서 출력)
//         --app=폴더(다른 버전의 저장소 폴더를 빌드해 비교. 그 폴더에도 node_modules가 있어야 한다)
//         --shot=폴더(첫 화면 사진 저장, 가상 자료인지·화면이 맞는지 확인용)
//
// 조건: 4배 느린 CPU·1.6Mbps·지연 150ms(measure-load.cjs와 같음). 서버 함수 시간은 CLAUDE.md의 운영 실측
// (첫 호출 3.7초, 평소 0.73초)을 가정으로 넣은 값이라 절대 시간이 아니라 단계별 비중과 전후 비교에 쓴다.
import { createRequire } from 'node:module';
import { createHash, X509Certificate } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const { chromium } = createRequire(import.meta.url)('playwright'); // package.json에 없다. NODE_PATH의 전역 설치본을 쓰려고 require로 읽는다
const option = (name, fallback) => process.argv.find(arg => arg.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const RUNS = Number(option('runs', 3));
const POOL = option('pool', 'shared');
const WAIT = Number(option('wait', 25)) * 1000; // 이만큼 기다려도 내용이 안 뜨면 '안 뜸'으로 적는다
const TRACE = process.argv.includes('--trace');
const APP = 'https://baekstrong.github.io/timetablemanager/';
const FUNCTIONS = 'https://strengthschool.netlify.app/.netlify/functions';
const PROJECT = 'demo-strength';
const API_KEY = 'measure-only-key';
const EMULATOR = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const NETWORK = { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 90_000 };
// 시트 함수: 첫 호출 3.7초 = 깨어나는 시간 3.0초 + 처리 0.58초 + 지연 0.15초로 나눠 가정한다.
const SERVER = { wake: 2970, sheets: 580, preflight: 20, auth: 80 };
// 휴일이 아닌 평일 아침으로 고정해 언제 돌려도 같은 화면을 잰다.
const FAKE_NOW = Date.parse('2026-12-16T09:00:00+09:00');

const CASES = [
    { name: '서버깨움', label: '서버가 쉬던 중 · 앱 파일은 폰에 있음', cold: true, cached: true },
    { name: '서버대기', label: '서버가 깨어 있음 · 앱 파일은 폰에 있음', cold: false, cached: true },
    { name: '새배포', label: '서버가 쉬던 중 · 새 버전 배포 직후(앱 파일 새로 받음)', cold: true, cached: false },
].filter(item => option('only-case', item.name).split(',').includes(item.name));
const ROLES = [
    { id: 'student', role: 'student', name: '가상회원01', title: "수강생 '내 수업'", home: '.student-class-week' },
    { id: 'coach', role: 'coach', name: '가상코치', title: "코치 '오늘'", home: '.today-daily .today-lesson' },
    // tap이 있으면 첫 화면이 뜬 뒤 그 버튼을 누른 순간부터 잰다. target의 모든 자리에 내용이 있어야 끝난 것으로 본다.
    { id: 'student-makeup', role: 'student', name: '가상회원01', title: "수강생 '보강 시간표'(첫 화면에서 이동)", home: '.student-class-week', tap: '보강 시간표', target: ['.student-makeup-slot[data-availability="open"]'] },
    { id: 'coach-schedule', role: 'coach', name: '가상코치', title: "코치 '시간표'(첫 화면에서 이동)", home: '.today-daily .today-lesson', tap: '시간표', target: ['.schedule-grid .student-tag'] },
    { id: 'student-log', role: 'student', name: '가상회원01', title: "수강생 '훈련일지'(첫 화면에서 이동)", home: '.student-class-week', tap: '훈련일지', log: true, target: ['#calendar .has-record', '#recordsList .card-enter'] },
    { id: 'coach-log', role: 'coach', name: '가상코치', title: "코치 '훈련일지'(첫 화면에서 이동)", home: '.today-daily .today-lesson', tap: '훈련일지', log: true, target: ['#allRecordsList [id^="student-section-"]'] },
].filter(item => option('only', item.id).split(',').includes(item.id));

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'measure-startup-'));
const cleanUp = () => fs.rmSync(work, { recursive: true, force: true });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { cleanUp(); process.exit(1); });
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// ── 가상 시트: 운영과 비슷한 17탭·790행 ──
const HEADERS = ['번호', '이름', '주횟수', '요일 및 시간', '특이사항', '신규/재등록', '시작날짜', '종료날짜', '결제금액',
    '결제일', '결제유무', '결제방식', '홀딩 사용여부', '홀딩 시작일', '홀딩 종료일', '핸드폰', '성별', '직업'];
const SCHEDULES = ['월1수1', '화5목5', '월4수4금4', '화2목2', '월5수5', '화4목4', '월6수6', '수2금2'];
function buildSheets() {
    const sheets = {};
    for (let offset = -15; offset <= 1; offset++) {
        const first = new Date(2026, 11 + offset, 1);
        const yy = String(first.getFullYear()).slice(2);
        const mm = String(first.getMonth() + 1).padStart(2, '0');
        const rows = Array.from({ length: offset === 1 ? 6 : 49 }, (_, i) => {
            const schedule = SCHEDULES[i % SCHEDULES.length];
            return [i + 1, `가상회원${String(i + 1).padStart(2, '0')}`, schedule.length / 2, schedule, '', '재등록',
                `${yy}${mm}01`, `${yy}${mm}28`, '31', `${yy}${mm}01`, 'O', '카드', 'X', '', '', '010-0000-0000', i % 2 ? '여' : '남', '회사원'].map(String);
        });
        sheets[`등록생 목록(${yy}년${first.getMonth() + 1}월)`] = [['등록생 목록'], HEADERS, ...rows];
    }
    return sheets;
}
const SHEETS = buildSheets();
const column = letter => letter.charCodeAt(0) - 65;
function readRange(range) {
    const [, name, from, to] = range.match(/^'?(.+?)'?!([A-Z])\d*:([A-Z])\d*$/);
    return { range, values: (SHEETS[name] || []).map(row => row.slice(column(from), column(to) + 1)) };
}

// ── 가짜 로그인 증표 ──
const base64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
function idToken({ name, role }) {
    const iat = Math.floor(FAKE_NOW / 1000) - 10;
    return `${base64({ alg: 'none', typ: 'JWT' })}.${base64({ iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: name, user_id: name,
        name, isCoach: role === 'coach', auth_time: iat, iat, exp: iat + 3600, firebase: { identities: {}, sign_in_provider: 'custom' } })}.`;
}

// ── Firestore 에뮬레이터에 가상 자료 넣기 ──
const encode = value => value === null ? { nullValue: null }
    : typeof value === 'boolean' ? { booleanValue: value }
        : typeof value === 'number' ? { integerValue: String(value) }
            : value instanceof Date ? { timestampValue: value.toISOString() }
                : Array.isArray(value) ? { arrayValue: { values: value.map(encode) } }
                : typeof value === 'object' ? { mapValue: { fields: encodeFields(value) } } : { stringValue: value };
const encodeFields = object => Object.fromEntries(Object.entries(object).map(([key, value]) => [key, encode(value)]));
async function seedFirestore() {
    const root = `projects/${PROJECT}/databases/(default)/documents`;
    const owner = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' };
    const docs = [];
    const add = (docPath, data) => docs.push({ update: { name: `${root}/${docPath}`, fields: encodeFields(data) } });
    for (let i = 1; i <= 49; i++) add(`users/가상회원${String(i).padStart(2, '0')}`, { isCoach: false, tier: 'sincere', tierMonth: '2026-12', xp: 120000, gradeSeen: 1 });
    add('users/가상코치', { isCoach: true });
    for (let i = 0; i < 12; i++) add(`makeupRequests/m${i}`, { studentName: `가상회원${String(i + 2).padStart(2, '0')}`, status: 'active',
        originalClass: { date: '2026-12-17', day: '목', period: 5 }, makeupClass: { date: '2026-12-18', day: '금', period: 4 }, createdAt: new Date(FAKE_NOW) });
    for (let i = 0; i < 20; i++) add(`posts/p${i}`, { title: `가상 글 ${i}`, content: '내용', author: '가상코치', isCoach: true, category: i ? 'free' : 'notice', pinned: !i, deleted: false, createdAt: new Date(FAKE_NOW - i * 3600_000) });
    for (let i = 0; i < 4; i++) add(`holidays/h${i}`, { date: `2026-11-0${i + 1}`, reason: '휴무' });
    for (let i = 0; i < 5; i++) add(`personalBests/b${i}`, { userName: `가상회원0${i + 1}`, exercise: '스쿼트', prType: 'oneRM', intensity: { value: 100, unit: 'kg' }, date: '2026-12-10', updatedAt: new Date(FAKE_NOW - i * 3600_000) });
    // 훈련일지용: 최근 14일 안의 기록(오늘 것 포함)과 종목·메모
    for (let i = 1; i <= 49; i++) {
        const name = `가상회원${String(i).padStart(2, '0')}`;
        for (const day of ['04', '08', '11', '15', '16']) for (const exercise of ['스쿼트', '벤치프레스', '데드리프트']) add(`records/r${i}-${day}-${exercise}`, { userName: name, date: `2026-12-${day}`, exercise, order: 0, timestamp: new Date(`2026-12-${day}T08:00:00+09:00`),
            sets: JSON.parse(JSON.stringify(Array.from({ length: 5 }, () => ({ intensity: { value: '60', unit: 'kg' }, reps: { value: '5', unit: '회' } })))) });
        add(`pinnedMemos/${name}`, { userName: name, memos: [] });
        add(`coachPinnedMemos/${name}`, { userName: name, memos: [] });
    }
    add('studentMeta/schedules', { map: Object.fromEntries(Array.from({ length: 49 }, (_, i) => [`가상회원${String(i + 1).padStart(2, '0')}`, SCHEDULES[i % SCHEDULES.length]])) });
    for (const exercise of ['스쿼트', '벤치프레스', '데드리프트']) add(`exercises/${exercise}`, { name: exercise });
    add('coachNotes/notes', { map: { 가상회원01: '가상 메모' } });
    for (let i = 0; i < docs.length; i += 400) {
        const response = await fetch(`http://${EMULATOR}/v1/${root}:commit`, { method: 'POST', headers: owner, body: JSON.stringify({ writes: docs.slice(i, i + 400) }) })
            .catch(() => { throw new Error('Firestore 에뮬레이터가 없습니다. 파일 맨 위 사용법대로 실행해주세요.'); });
        if (!response.ok) throw new Error(`에뮬레이터 자료 준비 실패: ${await response.text()}`);
    }
}

// ── 앱 빌드(가짜 설정값, 저장소의 dist는 건드리지 않는다) ──
function buildApp() {
    const outDir = path.join(work, 'dist');
    execFileSync('npx', ['vite', 'build', '--outDir', outDir, '--logLevel', 'error'], { cwd: option('app', process.cwd()), stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env,
        VITE_FIREBASE_API_KEY: API_KEY, VITE_FIREBASE_AUTH_DOMAIN: `${PROJECT}.firebaseapp.com`, VITE_FIREBASE_PROJECT_ID: PROJECT,
        VITE_FIREBASE_APP_ID: '1:1:web:1', VITE_FIREBASE_MESSAGING_SENDER_ID: '1', VITE_FIREBASE_STORAGE_BUCKET: '', VITE_FIREBASE_VAPID_KEY: '',
        VITE_SENTRY_DSN: '', VITE_FUNCTIONS_URL: `${FUNCTIONS}/sheets`, VITE_GOOGLE_SHEETS_ID: 'measure' } });
    const files = new Map();
    const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', png: 'image/png' };
    const collect = dir => fs.readdirSync(dir, { withFileTypes: true }).forEach(entry => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return collect(full);
        const ext = entry.name.split('.').pop();
        const raw = fs.readFileSync(full);
        const text = ['html', 'js', 'css', 'json'].includes(ext);
        files.set(`/timetablemanager/${path.relative(outDir, full)}`, { type: types[ext] || 'application/octet-stream', gzip: text, body: text ? zlib.gzipSync(raw) : raw });
    });
    collect(outDir);
    files.set('/timetablemanager/', files.get('/timetablemanager/index.html'));
    if (ROLES.some(item => item.log)) prepareTrainingLog(files);
    return files;
}

// 훈련일지는 빌드 없이 그대로 배포되므로 접속 정보가 파일에 적혀 있다. 가짜 프로젝트로 바꿔 내보내고,
// gstatic에서 받는 Firebase는 같은 버전의 npm 패키지로 대신한다(같은 파일이라 index.html의 무결성 확인도 그대로 통과한다).
function prepareTrainingLog(files) {
    const base = '/timetablemanager/training-log';
    const edit = (name, change) => {
        const file = files.get(`${base}/${name}`);
        const before = zlib.gunzipSync(file.body).toString();
        const after = change(before);
        if (after === before) throw new Error(`훈련일지 ${name}을 측정용으로 바꾸지 못했습니다.`);
        files.set(`${base}/${name}`, { ...file, body: zlib.gzipSync(after) });
    };
    edit('js/config.js', text => text.replace(/apiKey: ".*?"/, `apiKey: "${API_KEY}"`).replace(/projectId: ".*?"/, `projectId: "${PROJECT}"`).replace(/authDomain: ".*?"/, `authDomain: "${PROJECT}.firebaseapp.com"`));
    const html = zlib.gunzipSync(files.get(`${base}/index.html`).body).toString();
    const version = html.match(/firebasejs\/([\d.]+)\//)[1];
    execFileSync('npm', ['pack', `firebase@${version}`, '--silent'], { cwd: work, stdio: ['ignore', 'ignore', 'inherit'] });
    execFileSync('tar', ['xzf', `firebase-${version}.tgz`], { cwd: work });
    for (const [, name] of html.matchAll(/firebasejs\/[\d.]+\/([\w-]+\.js)/g)) files.set(`gstatic/${name}`, { body: zlib.gzipSync(fs.readFileSync(path.join(work, 'package', name))) });
}

// ── 모든 주소를 받는 가짜 서버 ──
function startServer(files, key, cert) {
    const state = { cold: false, revision: 'a', person: null, log: [], queries: [], unknown: new Set() };
    let instances = {};
    // 서버 함수는 한 번에 요청 하나만 처리한다. 쉬는 인스턴스가 없으면 새로 깨운다.
    // 그때 다른 인스턴스가 먼저 비면 그쪽이 처리하는지(shared), 새로 깨운 것을 끝까지 기다리는지(new)는
    // 운영에서 확인하지 못했다. 결과가 크게 달라지므로 --pool로 둘 다 재서 범위로 읽는다.
    async function runFunction(entry, name, ms) {
        const pool = instances[name] ||= { free: state.cold ? 0 : 4, waiting: [] };
        const release = () => { const next = pool.waiting.shift(); if (next) next(); else pool.free++; };
        if (pool.free > 0) pool.free--;
        else {
            entry.woke = true;
            if (POOL === 'new') await sleep(SERVER.wake);
            else await new Promise(resolve => { pool.waiting.push(resolve); setTimeout(release, SERVER.wake); });
        }
        await sleep(ms);
        release();
    }
    const readBody = async request => { const chunks = []; for await (const chunk of request) chunks.push(chunk); return Buffer.concat(chunks).toString(); };
    const server = http2.createSecureServer({ key, cert, allowHTTP1: true }, async (request, response) => {
        const url = new URL(request.url, `https://${request.headers[':authority'] || request.headers.host}`);
        const entry = { method: request.method, host: url.host, path: url.pathname, start: Date.now(), end: 0, woke: false };
        state.log.push(entry);
        response.on('close', () => { entry.end = Date.now(); entry.status = response.statusCode; });
        if (request.method === 'OPTIONS') await sleep(NETWORK.latency); // 크롬의 느린 네트워크 흉내는 사전 확인 요청에 적용되지 않아 직접 더한다
        const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, Authorization, Content-Type', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-max-age': '86400' };
        const json = value => { response.writeHead(200, { ...cors, 'content-type': 'application/json', 'content-encoding': 'gzip' }); response.end(zlib.gzipSync(JSON.stringify(value))); };
        try {
            if (url.host === new URL(APP).host) {
                const file = files.get(decodeURIComponent(url.pathname));
                if (!file) { response.writeHead(404); return response.end(); }
                // GitHub Pages는 10분만 캐시한다. 그 뒤에는 파일마다 '바뀌었는지' 다시 묻는다(304).
                const etag = `"${state.revision}"`;
                const headers = { etag, 'cache-control': 'max-age=0', 'content-type': file.type, ...(file.gzip ? { 'content-encoding': 'gzip' } : {}) };
                if (request.headers['if-none-match'] === etag) { response.writeHead(304, headers); return response.end(); }
                response.writeHead(200, headers); return response.end(file.body);
            }
            if (url.host === 'fonts.googleapis.com') { // index.css가 @import로 부르는 글꼴 목록. 실제 크기(압축 70KB)와 같은 빈 CSS, 하루 캐시
                response.writeHead(200, { ...cors, 'content-type': 'text/css', 'cache-control': 'private, max-age=86400' });
                return response.end(`/*${'x'.repeat(70_000)}*/`);
            }
            if (url.host === 'accounts.google.com') { // 실제 크기(압축 107KB)와 같은 빈 스크립트
                response.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'private, max-age=3600' });
                return response.end(`/*${'x'.repeat(107_000)}*/`);
            }
            if (url.host === 'www.gstatic.com' && files.has(`gstatic/${url.pathname.split('/').pop()}`)) { // 1년 캐시
                response.writeHead(200, { ...cors, 'content-type': 'text/javascript', 'content-encoding': 'gzip', 'cache-control': 'public, max-age=31536000' });
                return response.end(files.get(`gstatic/${url.pathname.split('/').pop()}`).body);
            }
            if (url.host === 'firestore.googleapis.com') {
                const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => !name.startsWith(':') && name !== 'connection'));
                // 에뮬레이터가 닫은 연결을 다시 쓰면 통신이 끊기므로 매번 새로 잇는다(agent: false)
                const upstream = http.request(`http://${EMULATOR}${request.url}`, { method: request.method, agent: false, headers: { ...headers, host: EMULATOR } }, reply => {
                    const { connection, 'transfer-encoding': encoding, 'keep-alive': keepAlive, ...rest } = reply.headers;
                    response.writeHead(reply.statusCode, rest);
                    reply.pipe(response);
                    if (request.method === 'GET') { // 조회 결과가 다 온 때는 응답 흐름의 CURRENT 표시로 안다
                        let text = '';
                        reply.on('data', chunk => {
                            text += chunk;
                            text = text.replace(/"targetChangeType":\s*"CURRENT",\s*"targetIds":\s*\[([^\]]*)\]/g, (_, ids) => {
                                ids.split(',').map(Number).forEach(id => { const query = state.queries.findLast(item => item.id === id && !item.end); if (query) query.end = Date.now(); });
                                return '';
                            }).slice(-20_000);
                        });
                    }
                });
                upstream.on('error', () => response.destroy?.());
                response.on('close', () => upstream.destroy());
                // 통신 한 번에 여러 조회가 실릴 수 있어 실제 조회는 본문의 addTarget으로 센다.
                if (request.method === 'POST') {
                    const chunks = [];
                    request.on('data', chunk => chunks.push(chunk));
                    request.on('end', () => {
                        for (const [name, value] of new URLSearchParams(Buffer.concat(chunks).toString())) {
                            const target = name.endsWith('___data__') && JSON.parse(value).addTarget;
                            if (!target) continue;
                            const query = target.query?.structuredQuery;
                            state.queries.push({ id: target.targetId, kind: 'Firestore 조회', method: '', host: '', start: Date.now(), end: 0,
                                path: query ? `${query.from[0].collectionId}(${JSON.stringify(query.where || '').match(/(?<="fieldPath":")[^"]+/g)?.join(',') || ''})` : target.documents.documents.map(item => item.split('/documents/')[1]).join(',') });
                        }
                    });
                }
                return request.pipe(upstream);
            }
            if (url.host === new URL(FUNCTIONS).host) {
                const [name, action] = url.pathname.replace('/.netlify/functions/', '').split('/');
                if (request.method === 'OPTIONS') { await runFunction(entry, name, SERVER.preflight); response.writeHead(200, cors); return response.end(); }
                const body = await readBody(request);
                await runFunction(entry, name, SERVER.sheets);
                if (action === 'info') return json({ success: true, sheets: Object.keys(SHEETS) });
                if (action === 'batchGet') return json({ success: true, valueRanges: JSON.parse(body).ranges.map(readRange) });
                if (name === 'coach-renewal') return json({ success: true, date: '2026-12-16', lessons: [] });
                state.unknown.add(url.pathname); return json({ success: true });
            }
            if (request.method === 'OPTIONS') { response.writeHead(200, cors); return response.end(); }
            await sleep(SERVER.auth);
            if (url.host === 'securetoken.googleapis.com') { const token = idToken(state.person); return json({ access_token: token, id_token: token, expires_in: '3600', refresh_token: 'refresh', token_type: 'Bearer', user_id: state.person.name, project_id: '1' }); }
            if (url.pathname.endsWith('accounts:lookup')) return json({ users: [{ localId: state.person.name, displayName: state.person.name, lastLoginAt: String(FAKE_NOW), createdAt: '1700000000000' }] });
            state.unknown.add(url.host); return json({});
        } catch (error) { console.error('가짜 서버 오류', url.href, error.message); response.destroy?.(); }
    });
    return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, state, port: server.address().port, reset: () => { instances = {}; state.log = []; state.queries = []; } })));
}

const kind = entry => entry.host === new URL(APP).host ? '앱 파일' : /securetoken|identitytoolkit/.test(entry.host) ? '로그인'
    : entry.host === 'firestore.googleapis.com' ? 'Firestore' : entry.host === new URL(FUNCTIONS).host ? '서버 함수' : '기타';

async function inPairs(items, run) {
    const results = [];
    for (let i = 0; i < items.length; i += 2) results.push(...await Promise.all(items.slice(i, i + 2).map(run)));
    return results;
}

async function measureOnce(browser, server, person, test) {
    const { state } = server;
    Object.assign(state, { person, cold: false, revision: 'a' });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', timezoneId: 'Asia/Seoul', locale: 'ko-KR' });
    const errors = [];
    let measuring = false;
    try {
        await context.addInitScript(({ offset, home, target }) => {
            const RealDate = Date;
            window.Date = class extends RealDate {
                constructor(...args) { if (args.length) super(...args); else super(RealDate.now() + offset); }
                static now() { return RealDate.now() + offset; }
            };
            window.__marks = {};
            const mark = name => { window.__marks[name] ??= performance.now(); };
            const check = () => {
                if (target && target.every(selector => document.querySelector(selector))) mark('target');
                const root = document.getElementById('root');
                if (!root?.childElementCount) return;
                mark('first'); // 앱이 처음 그려짐('로그인 정보를 확인하고 있어요')
                if (!document.querySelector('.login-container')) mark('login');
                if (document.querySelector(home)) mark('content');
            };
            new MutationObserver(check).observe(document, { childList: true, subtree: true });
        }, { offset: FAKE_NOW - Date.now(), home: person.home, target: person.target });
        // 준비: 1시간 넘게 지난 로그인 세션과(재방문이면) 받아 둔 앱 파일을 폰에 남긴다.
        const seed = await context.newPage();
        await seed.goto(`${APP}manifest.json`);
        await seed.evaluate(async ({ name, isCoach, apiKey, token }) => {
            localStorage.setItem('savedUser', JSON.stringify({ name, password: '', isCoach }));
            await new Promise((resolve, reject) => {
                const open = indexedDB.open('firebaseLocalStorageDb', 1);
                open.onupgradeneeded = () => open.result.createObjectStore('firebaseLocalStorage', { keyPath: 'fbase_key' });
                open.onerror = reject;
                open.onsuccess = () => {
                    const tx = open.result.transaction('firebaseLocalStorage', 'readwrite');
                    tx.objectStore('firebaseLocalStorage').put({ fbase_key: `firebase:authUser:${apiKey}:[DEFAULT]`, value: { uid: name, displayName: name, emailVerified: false, isAnonymous: false, providerData: [],
                        stsTokenManager: { refreshToken: 'refresh', accessToken: token, expirationTime: Date.now() - 1000 }, createdAt: '1700000000000', lastLoginAt: '1700000000000', apiKey, appName: '[DEFAULT]' } });
                    tx.oncomplete = () => { open.result.close(); resolve(); };
                };
            });
        }, { name: person.name, isCoach: person.role === 'coach', apiKey: API_KEY, token: idToken(person) });
        if (test.cached) await seed.evaluate(async base => {
            const html = await (await fetch(base)).text();
            await Promise.all([...html.matchAll(/(?:src|href)=\\?"(\/timetablemanager\/assets\/[^"\\]+)/g)].map(match => fetch(match[1]).then(reply => reply.arrayBuffer())));
        }, APP);
        if (person.log) { // 훈련일지를 전에 열어 본 폰: 앱 파일·Firebase·마지막 명단이 남아 있다
            await seed.goto(`${APP}training-log/index.html`);
            await seed.waitForFunction(() => window.__marks?.target, null, { timeout: WAIT, polling: 100 });
        }
        await seed.close();

        const page = await context.newPage();
        page.on('pageerror', error => errors.push(error.message));
        const cdp = await context.newCDPSession(page);
        const slowDown = async () => {
            await cdp.send('Network.enable');
            await cdp.send('Network.emulateNetworkConditions', NETWORK);
            await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        };
        const waitFor = name => page.waitForFunction(key => window.__marks?.[key], name, { timeout: WAIT, polling: 100 });
        if (person.tap) {
            await page.goto(APP, { waitUntil: 'commit' });
            await waitFor('content');
            await sleep(3000); // 첫 화면의 뒤이은 조회·저장이 끝난 뒤 누른다
            await slowDown();
        } else await slowDown();
        server.reset();
        state.cold = test.cold;
        if (!test.cached) state.revision = 'b';
        let start;
        if (person.tap) start = await page.evaluate(label => {
            const button = [...document.querySelectorAll('button')].find(item => item.textContent.trim() === label);
            delete window.__marks.target;
            const now = performance.timeOrigin + performance.now();
            button.click();
            return now;
        }, person.tap);
        else await page.goto(APP, { waitUntil: 'commit' });
        measuring = true;
        await waitFor(person.tap ? 'target' : 'content');
        const page0 = await page.evaluate(() => ({ marks: window.__marks, origin: performance.timeOrigin }));
        start ??= page0.origin;
        const marks = Object.fromEntries(Object.entries(page0.marks).map(([name, value]) => [name, value + page0.origin - start]));
        marks.done = person.tap ? marks.target : marks.content;
        const log = [...state.log.map(entry => ({ ...entry, kind: kind(entry) })), ...state.queries].sort((a, b) => a.start - b.start)
            .map(entry => ({ ...entry, start: entry.start - start, end: entry.end ? entry.end - start : null }))
            .filter(entry => entry.start < marks.done);
        if (errors.length) throw new Error(`화면 오류: ${errors[0]}`);
        if (option('shot')) await page.screenshot({ path: path.join(option('shot'), `${person.id}-${test.name}.png`) });
        return { marks, log };
    } catch (error) {
        const stuck = measuring && error.name === 'TimeoutError' && !errors.length;
        if (option('shot')) await context.pages().at(-1)?.screenshot({ path: path.join(option('shot'), `${person.id}-${test.name}-실패.png`), fullPage: true }).catch(() => {});
        if (stuck) return { marks: { done: Infinity }, log: [] }; // 화면이 멈춘 것도 결과다
        throw new Error(`${person.title} · ${test.name} 측정 실패: ${error.message.split('\n')[0]} (${context.pages().map(item => item.url()).join(', ')})${errors.length ? ` 화면 오류: ${errors[0]}` : ''}`);
    } finally { await context.close(); }
}

// 앞 요청이 끝난 뒤에 시작한 요청을 이어 붙인 가장 긴 줄. 서로 상관없는 요청이 이어질 수도 있는 어림값이라 전후 비교에만 쓴다.
// 답이 폰에 닿고 다음 요청이 오기까지 보통 지연(150ms)이 걸리므로 100ms 안에 온 요청은 기다린 것으로 보지 않는다.
// Firestore는 통신이 계속 열려 있어 요청 대신 조회 하나하나를 쓴다. 사전 확인 요청은 본 요청의 일부로 본다.
function steps(log) {
    const chain = [];
    for (const entry of log.filter(item => item.end && item.kind !== 'Firestore' && item.method !== 'OPTIONS').sort((a, b) => a.end - b.end))
        if (!chain.length || entry.start >= chain.at(-1).end + 100) chain.push(entry);
    return chain;
}
const seconds = ms => ms === Infinity ? `${WAIT / 1000}초 안에 안 뜸` : ms < 95 ? '0.1초 미만' : `${(ms / 1000).toFixed(1)}초`;
function report(person, test, results) {
    const total = median(results.map(result => result.marks.done));
    const mid = results.find(result => result.marks.done === total);
    const { first, login } = mid.marks;
    if (total === Infinity) return console.log(`\n■ ${person.title} — ${test.name}\n  ${RUNS}회: ${results.map(result => seconds(result.marks.done)).join(', ')}`);
    const requests = mid.log.filter(entry => entry.method !== 'OPTIONS');
    const count = name => requests.filter(entry => entry.kind === name).length;
    const calls = mid.log.filter(entry => entry.kind === '서버 함수');
    const serverEnd = Math.max(0, ...calls.map(entry => entry.end).filter(Boolean));
    console.log(`\n■ ${person.title} — ${person.tap ? (test.cached ? '훈련일지·앱 파일은 폰에 있음' : '새 버전 배포 직후(앱 파일 새로 받음)') : test.label}`);
    console.log(`  ${person.tap ? '누른 뒤' : '첫 화면'} 내용까지 ${seconds(total)} (${RUNS}회: ${results.map(result => seconds(result.marks.done)).join(', ')})`);
    if (!person.tap) console.log(`  ① 앱 파일 받기·실행 ${seconds(first)} → ② 로그인 복원 ${seconds(login - first)} → ③ 시트·Firestore 조회와 표시 ${seconds(total - login)}`);
    if (calls.length) console.log(`  서버 함수 마지막 응답 ${seconds(serverEnd)} `);
    console.log(`  내용이 보이기 전 요청 수: 앱 파일 ${count('앱 파일')}, 로그인 ${count('로그인')}, 서버 함수 ${count('서버 함수')}(+사전확인 ${calls.length - count('서버 함수')}, 새로 깨운 서버 ${calls.filter(entry => entry.woke).length}), Firestore 조회 ${count('Firestore 조회')} / 순서대로 기다린 단계 ${steps(mid.log).length}`);
    if (TRACE) console.log(`  단계: ${steps(mid.log).map(entry => `${entry.kind}:${entry.path.split('/').pop()}`).join(' → ')}`);
    if (TRACE) mid.log.forEach(entry => console.log(`    ${String(Math.round(entry.start)).padStart(6)} → ${entry.end ? String(Math.round(entry.end)).padStart(6) : '진행 중'}  ${entry.kind} ${entry.method} ${entry.path.split('/').slice(-2).join('/')}${entry.status && entry.status !== 200 ? ` ${entry.status}` : ''}${entry.woke ? ' (서버 깨움)' : ''}`));
}

try {
    await seedFirestore();
    const files = buildApp();
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-keyout', path.join(work, 'key.pem'), '-out', path.join(work, 'cert.pem')], { stdio: 'ignore' });
    const [key, cert] = ['key.pem', 'cert.pem'].map(name => fs.readFileSync(path.join(work, name)));
    // 인증서 오류를 통째로 무시하면 크롬이 파일을 캐시하지 않는다. 이 인증서만 믿게 해야 '폰에 받아 둔 파일'이 재현된다.
    const spki = createHash('sha256').update(new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
    // 화면별로 브라우저와 서버를 따로 띄워 두 개씩 나란히 잰다(더 많으면 이 컴퓨터가 바빠져 시간이 늘어난다).
    const outputs = await inPairs(ROLES, async person => {
        const server = await startServer(files, key, cert);
        const browser = await chromium.launch({
            env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/proxy/i.test(key))), // 모든 요청이 가짜 서버로 바로 간다
            args: [`--host-resolver-rules=MAP * 127.0.0.1:${server.port}`, '--no-proxy-server', `--ignore-certificate-errors-spki-list=${spki}`] });
        const rows = [];
        try {
            for (const test of CASES) {
                if (person.tap && (test.name === '서버깨움' || (test.name === '새배포' && !person.log))) continue; // 이동은 첫 화면이 이미 서버를 깨운 뒤고, 시간표는 새로 받을 파일이 없다
                const results = [];
                for (let i = 0; i < RUNS; i++) results.push(await measureOnce(browser, server, person, test));
                rows.push([person, test, results]);
            }
            if (server.state.unknown.size) console.warn('가짜 응답이 없는 요청:', [...server.state.unknown].join(', '));
        } finally { await browser.close(); server.server.close(); }
        return rows;
    });
    outputs.flat().forEach(row => report(...row));
    process.exitCode = 0;
} finally { cleanUp(); }
process.exit();
