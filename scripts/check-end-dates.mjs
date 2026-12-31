/**
 * 종료일이 틀렸을 수 있는 수강생 찾기 — 읽기 전용. 시트와 앱 데이터에 아무것도 쓰지 않는다.
 *
 * 사용법(운영 열쇠가 있는 맥에서만): node scripts/check-end-dates.mjs
 *   열쇠 위치를 따로 지정하려면 --keys=<timetablemanager 폴더>
 * 결과에는 수강생 실명이 나온다. 화면으로만 보고 파일·커밋·PR·GitHub Actions에 남기지 말 것.
 */
import path from 'node:path';
import os from 'node:os';
import { existsSync, readdirSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { buildSync } from 'esbuild';
import { GoogleAuth } from 'google-auth-library';

if (process.env.CI) { console.error('공개 로그에 실명이 남으므로 CI에서는 실행하지 않습니다.'); process.exit(1); }
process.env.TZ = 'Asia/Seoul';
const root = path.resolve(process.argv.find(a => a.startsWith('--keys='))?.slice(7) || path.join(import.meta.dirname, '..'));
const sheetKey = readdirSync(root).find(f => /^timetable-manager-.*\.json$/.test(f));
const adminKey = path.join(root, 'firebase-admin-key.json');
if (!sheetKey || !existsSync(adminKey)) {
    console.error(`열쇠 파일을 찾지 못했습니다(${root}).\n필요한 파일: timetable-manager-….json, firebase-admin-key.json`);
    process.exit(1);
}
const SPREADSHEET_ID = process.env.VITE_GOOGLE_SHEETS_ID || '1gZvM6GqiEZRqhpkzTTbX93cl6vaf15pA3yII_t6uIgo';

const reader = async (keyFile, scope) => {
    const client = await new GoogleAuth({ keyFile, scopes: [scope] }).getClient();
    const { token } = await client.getAccessToken();
    return async (url) => {
        const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000) });
        if (!res.ok) throw new Error(`읽기 실패 ${res.status}`);
        return res.json();
    };
};
const plain = v => !v ? null : 'mapValue' in v ? plainFields(v.mapValue.fields)
    : 'arrayValue' in v ? (v.arrayValue.values || []).map(plain)
        : 'integerValue' in v ? Number(v.integerValue) : Object.values(v)[0];
const plainFields = (fields = {}) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, plain(v)]));

const readSheet = await reader(path.join(root, sheetKey), 'https://www.googleapis.com/auth/spreadsheets.readonly');
const readStore = await reader(adminKey, 'https://www.googleapis.com/auth/datastore');
const projectId = JSON.parse(readFileSync(adminKey, 'utf8')).project_id;
const collection = async (name) => {
    const docs = [];
    let pageToken = '';
    do {
        const page = await readStore(`https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/${name}?pageSize=300${pageToken && `&pageToken=${encodeURIComponent(pageToken)}`}`);
        docs.push(...(page.documents || []).map(d => plainFields(d.fields)));
        pageToken = page.nextPageToken || '';
    } while (pageToken);
    return docs;
};
const readRegistrations = async (registrationsFromSheet) => {
    const base = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}`;
    const info = await readSheet(`${base}?fields=sheets.properties.title`);
    const names = info.sheets.map(s => s.properties.title).filter(t => /^등록생 목록\(\d+년\d+월\)$/.test(t));
    const data = await readSheet(`${base}/values:batchGet?${names.map(n => `ranges=${encodeURIComponent(`${n}!A:R`)}`).join('&')}`);
    return names.flatMap((n, i) => registrationsFromSheet(n, data.valueRanges[i].values));
};

// 앱의 계산 코드를 그대로 쓰려고 즉석에서 묶는다
const tmp = mkdtempSync(path.join(os.tmpdir(), 'end-date-check-'));
try {
    const outfile = path.join(tmp, 'check.mjs');
    buildSync({ entryPoints: [path.join(import.meta.dirname, 'end-date-check.js')], bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'silent', define: { 'import.meta.env': '{}' } });
    const { checkEndDates, registrationsFromSheet } = await import(pathToFileURL(outfile));
    const [registrations, holidays, holdings, makeups] = await Promise.all([
        readRegistrations(registrationsFromSheet), collection('holidays'), collection('holdingRequests'), collection('makeupRequests'),
    ]);
    const today = new Intl.DateTimeFormat('sv-SE').format(new Date());
    const { short, overlap, other } = checkEndDates(registrations, { holidays, holdings, makeups, today });
    const where = r => `${r.name} (${r.sheet} ${r.rowNumber}행, ${r.schedule}, ${r.start} 시작${r.ended ? ', 이미 종료' : ''})`;
    console.log(`등록 ${registrations.length}건 확인 (오늘 ${today})`);
    console.log(`\n[1] 결석 기록이 있는데 종료일이 짧은 사람: ${short.length}건`);
    short.forEach(r => console.log(`- ${where(r)}\n  지금 ${r.stored} → 계산 ${r.expected} / 결석 ${r.absences.join(', ')} / 홀딩 ${r.held}건`));
    console.log(`\n[2] 다음 등록과 날짜가 겹치는 사람: ${overlap.length}건`);
    overlap.forEach(r => console.log(`- ${where(r)}\n  지금 종료 ${r.stored}, 다음 시작 ${r.nextStart} (${r.nextSheet} ${r.nextRow}행) / 결석 ${r.absences.join(', ') || '없음'}`));
    console.log(`\n[3] 참고 — 그 밖에 계산과 다른 사람: ${other.length}건 (손으로 맞춘 날짜일 수 있음)`);
    other.forEach(r => console.log(`- ${where(r)}: 지금 ${r.stored}, 계산 ${r.expected || '불가'}`));
} finally {
    rmSync(tmp, { recursive: true, force: true });
}
