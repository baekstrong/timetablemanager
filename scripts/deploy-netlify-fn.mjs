// Netlify 함수 하나만 바꿔 배포한다. 다른 함수·정적 파일·예약 실행은 지금 운영 중인 것을 그대로 넘긴다.
// GitHub Actions(.github/workflows/netlify-function.yml)에서 실행한다.
//
// 사용: node scripts/deploy-netlify-fn.mjs push          → 확인만(아무것도 바꾸지 않음)
//       node scripts/deploy-netlify-fn.mjs push --deploy → 배포
// 필요한 환경변수: NETLIFY_AUTH_TOKEN, 배포할 때는 FIREBASE_ADMIN_KEY(서비스 계정 JSON 전체)
//
// ⚠️ 저장소가 공개라 Actions 로그도 누구나 본다. 키·토큰·응답 원문을 출력하지 말 것.
//    번들에는 서비스 계정 키가 들어 있으므로 artifact로 올리거나 커밋하지 말 것.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const API = 'https://api.netlify.com/api/v1';
const SITE_NAME = 'strengthschool';
const RUNTIME = 'nodejs22.x';
export const ALLOWED = ['push', 'sheets'];

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

export function functionDigests(deploy) {
  const list = deploy?.available_functions;
  if (!Array.isArray(list) || !list.length) throw new Error('운영 중인 함수 목록을 읽지 못해 멈춥니다.');
  return Object.fromEntries(list.map(({ n, d }) => {
    if (!n || !/^[0-9a-f]{64}$/.test(d || '')) throw new Error('운영 중인 함수의 식별값을 읽지 못해 멈춥니다.');
    return [n, d];
  }));
}

export const schedulesOf = (deploy) => (deploy?.function_schedules || [])
  .map(({ name, cron }) => ({ name, cron })).sort((a, b) => a.name.localeCompare(b.name));

// 운영 상태에서 name 함수 하나만 바꾼 배포 내용을 만든다.
export function planDeploy(deploy, files, name, digest) {
  const functions = functionDigests(deploy);
  if (!functions[name]) throw new Error(`운영 중인 함수에 ${name}이(가) 없어 멈춥니다.`);
  if (!Array.isArray(files) || !files.length || files.some((f) => !f.path || !f.sha)) throw new Error('운영 중인 정적 파일 목록을 읽지 못해 멈춥니다.');
  const schedules = schedulesOf(deploy);
  // 예약 함수가 있는데 예약 목록이 비어 있으면 배포 뒤 예약이 사라질 수 있다.
  if (functions['coach-renewal-reminder'] && !schedules.some((s) => s.name === 'coach-renewal-reminder')) throw new Error('재등록 알림의 예약 시간을 읽지 못해 멈춥니다.');
  return {
    files: Object.fromEntries(files.map((f) => [f.path, f.sha])),
    functions: { ...functions, [name]: digest },
    function_schedules: schedules,
    draft: false,
    branch: 'main',
  };
}

// 새 함수 말고 다른 것까지 올리라고 하면 업로드 전에 멈춘다.
export function assertOnlyRequired(created, digest) {
  const files = created.required || [];
  const fns = created.required_functions || [];
  if (files.length || fns.some((d) => d !== digest) || created.required_edge_functions?.length || created.required_server?.length) {
    throw new Error(`다른 파일까지 올리라고 해서 멈춥니다(파일 ${files.length}개, 함수 ${fns.length}개).`);
  }
}

export function assertPreserved(before, after, name, digest) {
  const a = functionDigests(before);
  const b = functionDigests(after);
  const expected = { ...a, [name]: digest };
  const names = new Set([...Object.keys(expected), ...Object.keys(b)]);
  const wrong = [...names].filter((n) => expected[n] !== b[n]);
  if (wrong.length) throw new Error(`배포 뒤 함수가 예상과 다릅니다: ${wrong.join(', ')}`);
  if (JSON.stringify(schedulesOf(before)) !== JSON.stringify(schedulesOf(after))) throw new Error('배포 뒤 예약 실행 설정이 달라졌습니다.');
}

export function createClient(token, fetchImpl = fetch) {
  return async (method, url, { json, bytes } = {}) => {
    const res = await fetchImpl(`${API}${url}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(json ? { 'Content-Type': 'application/json' } : {}),
        ...(bytes ? { 'Content-Type': 'application/octet-stream' } : {}),
      },
      body: json ? JSON.stringify(json) : bytes,
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) throw new Error(`Netlify 요청 실패(${method} ${url.split('?')[0]}): ${res.status}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  };
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

export async function readLive(api) {
  const sites = await api('GET', `/sites?name=${SITE_NAME}&filter=all`);
  const site = sites.find((s) => s.name === SITE_NAME);
  if (!site?.published_deploy?.id) throw new Error(`${SITE_NAME} 사이트를 찾지 못했습니다.`);
  const deploy = await api('GET', `/sites/${site.id}/deploys/${site.published_deploy.id}`);
  const files = await api('GET', `/deploys/${deploy.id}/files`);
  return { siteId: site.id, deploy, files };
}

const publishedId = async (api, siteId) => (await api('GET', `/sites/${siteId}`)).published_deploy?.id;

export async function deployFunction(api, live, name, zip, { wait = 3000, tries = 60 } = {}) {
  const digest = sha256(zip);
  const { siteId, deploy: before } = live;
  const plan = planDeploy(before, live.files, name, digest);
  // 준비하는 사이 다른 배포가 나갔으면 그 배포를 되돌리게 되므로 멈춘다.
  if (await publishedId(api, siteId) !== before.id) throw new Error('준비하는 사이 다른 배포가 나가서 멈춥니다.');

  const created = await api('POST', `/sites/${siteId}/deploys`, { json: plan });
  try {
    assertOnlyRequired(created, digest);
    if (created.required_functions?.includes(digest)) {
      await api('PUT', `/deploys/${created.id}/functions/${name}?runtime=${RUNTIME}&size=${zip.length}`, { bytes: zip });
    }
  } catch (error) {
    await api('POST', `/deploys/${created.id}/cancel`).catch(() => {});
    throw error;
  }

  try {
    let after;
    for (let i = 0; ; i += 1) {
      after = await api('GET', `/sites/${siteId}/deploys/${created.id}`);
      if (after.state === 'ready') break;
      if (after.state === 'error') throw new Error('Netlify가 배포에 실패했습니다.');
      if (i >= tries) throw new Error('배포가 제시간에 끝나지 않았습니다.');
      await pause(wait);
    }
    assertPreserved(before, after, name, digest);
    // 운영이 아닌 배포로 잡히는 경우가 있어 직접 운영으로 지정한다(2026-12-03 sheets 배포 사례).
    if (await publishedId(api, siteId) !== created.id) await api('POST', `/sites/${siteId}/deploys/${created.id}/restore`);
    for (let i = 0; await publishedId(api, siteId) !== created.id; i += 1) {
      if (i >= tries) throw new Error('새 배포가 운영으로 지정되지 않았습니다.');
      await pause(wait);
    }
  } catch (error) {
    await api('POST', `/deploys/${created.id}/cancel`).catch(() => {});
    if (await publishedId(api, siteId) !== before.id) await api('POST', `/sites/${siteId}/deploys/${before.id}/restore`);
    throw error;
  }
  return { id: created.id, previousId: before.id };
}

async function bundle(name) {
  let key;
  try { key = JSON.parse(process.env.FIREBASE_ADMIN_KEY); } catch { throw new Error('FIREBASE_ADMIN_KEY를 읽지 못했습니다.'); }
  if (key?.project_id !== 'traininglogforclients' || !key.client_email || !key.private_key) throw new Error('FIREBASE_ADMIN_KEY가 이 앱의 것이 아닙니다.');
  const { build } = await import('esbuild');
  // 앱 의존성과 섞이면 npm 설치가 실패해 묶음 도구는 별도 폴더에 설치한다(워크플로 참고).
  const { zipFunction } = await import(pathToFileURL(path.join(process.env.ZIP_TOOL_DIR, 'node_modules/@netlify/zip-it-and-ship-it/dist/main.js')).href);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'netlify-fn-'));
  try {
    await fs.writeFile(path.join(dir, 'package.json'), '{"type":"commonjs"}');
    const outfile = path.join(dir, 'src', `${name}.cjs`);
    await build({
      entryPoints: [`netlify/functions/${name}.js`], bundle: true, platform: 'node', target: 'node22', format: 'cjs', outfile, logLevel: 'silent',
      define: {
        'process.env.FIREBASE_ADMIN_PROJECT_ID': JSON.stringify(key.project_id),
        'process.env.FIREBASE_ADMIN_CLIENT_EMAIL': JSON.stringify(key.client_email),
        'process.env.FIREBASE_ADMIN_PRIVATE_KEY': JSON.stringify(key.private_key),
      },
    }).catch(() => { throw new Error('함수를 묶는 데 실패했습니다.'); });
    const res = await createRequire(import.meta.url)(outfile).handler({ httpMethod: 'OPTIONS', headers: {} });
    if (res.statusCode !== 200) throw new Error('묶은 함수가 정상 응답하지 않습니다.');
    const zipDir = path.join(dir, 'zip');
    await fs.mkdir(zipDir);
    const artifact = await zipFunction(outfile, zipDir, { basePath: dir, repositoryRoot: dir, config: { '*': { nodeBundler: 'zisi', nodeVersion: '22.x' } } });
    return await fs.readFile(artifact.path);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function main() {
  const [name, mode] = process.argv.slice(2);
  if (!ALLOWED.includes(name)) throw new Error(`배포할 수 있는 함수: ${ALLOWED.join(', ')}`);
  if (!process.env.NETLIFY_AUTH_TOKEN) throw new Error('GitHub 비밀값 NETLIFY_AUTH_TOKEN이 없습니다.');
  const api = createClient(process.env.NETLIFY_AUTH_TOKEN.trim());
  const live = await readLive(api);
  const zip = await bundle(name);
  planDeploy(live.deploy, live.files, name, sha256(zip));
  console.log(`운영 확인: 함수 ${live.deploy.available_functions.length}개, 파일 ${live.files.length}개, 예약 ${schedulesOf(live.deploy).length}개. ${name} 묶기 성공(${Math.round(zip.length / 1024)}KB).`);
  if (mode !== '--deploy') { console.log('확인만 했습니다. 바뀐 것은 없습니다.'); return; }
  const { id, previousId } = await deployFunction(api, live, name, zip);
  const ping = await fetch(`https://${SITE_NAME}.netlify.app/.netlify/functions/${name}`, { method: 'OPTIONS', signal: AbortSignal.timeout(30000) });
  if (ping.status !== 200) {
    await api('POST', `/sites/${live.siteId}/deploys/${previousId}/restore`);
    throw new Error(`배포한 함수가 응답하지 않아(${ping.status}) 이전 배포로 되돌렸습니다.`);
  }
  console.log(`배포 완료: ${id} (이전 배포: ${previousId}). ${name}만 바뀌었고 나머지는 그대로입니다.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exit(1); });
}
