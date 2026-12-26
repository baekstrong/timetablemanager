import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { createClient, deployFunction, planDeploy, readLive } from './deploy-netlify-fn.mjs';

const d = (c) => c.repeat(64);
const zip = Buffer.from('new push');
const digest = crypto.createHash('sha256').update(zip).digest('hex');
const schedules = [{ name: 'coach-renewal-reminder', cron: '*/10 0 * * 1-5' }];
const live = () => ({
  id: 'old', state: 'ready', function_schedules: schedules,
  available_functions: [{ n: 'push', d: d('a') }, { n: 'sheets', d: d('b') }, { n: 'coach-renewal-reminder', d: d('c') }],
});
const files = [{ path: '/index.html', sha: 'x1' }];

// Netlify를 흉내 낸다. opts로 이상 상황을 만든다.
function fakeNetlify(opts = {}) {
  const state = { published: 'old', deploys: { old: live() }, calls: [], body: null };
  const fetchImpl = async (url, { method, body }) => {
    const p = new URL(url).pathname.replace('/api/v1', '');
    state.calls.push(`${method} ${p}`);
    const ok = (v) => new Response(JSON.stringify(v));
    if (p === '/sites') return ok([{ id: 's', name: 'strengthschool', published_deploy: { id: state.published } }]);
    if (p === '/sites/s') return ok({ published_deploy: { id: state.published } });
    if (p.endsWith('/files')) return ok(files);
    if (method === 'POST' && p === '/sites/s/deploys') {
      state.body = JSON.parse(body);
      state.deploys.new = {
        id: 'new', state: 'uploading', function_schedules: opts.dropSchedule ? [] : state.body.function_schedules,
        available_functions: Object.entries(state.body.functions).filter(([n]) => n !== opts.dropFn).map(([n, v]) => ({ n, d: v })),
      };
      return ok({ id: 'new', required: opts.required || [], required_functions: opts.requiredFns || [digest] });
    }
    if (method === 'PUT') {
      state.deploys.new.state = 'ready';
      if (!opts.notPublished) state.published = 'new';
      return ok({});
    }
    if (p.endsWith('/restore')) { state.published = p.split('/')[4]; return ok({}); }
    if (p.endsWith('/cancel')) return ok({});
    return ok(state.deploys[p.split('/').pop()]);
  };
  return { state, api: createClient('token', fetchImpl) };
}
const run = async (opts) => {
  const { state, api } = fakeNetlify(opts);
  const result = await deployFunction(api, await readLive(api), 'push', zip, { wait: 0, tries: 2 }).catch((e) => e);
  return { state, result };
};

describe('Netlify 함수 하나만 배포', () => {
  it('push만 바꾸고 나머지 함수·파일·예약은 그대로 넘긴다', async () => {
    const { state, result } = await run();
    expect(result).toEqual({ id: 'new', previousId: 'old' });
    expect(state.published).toBe('new');
    expect(state.body).toEqual({
      files: { '/index.html': 'x1' }, function_schedules: schedules, draft: false, branch: 'main',
      functions: { push: digest, sheets: d('b'), 'coach-renewal-reminder': d('c') },
    });
  });

  it.each([{ required: ['x1'] }, { requiredFns: [digest, d('b')] }])('다른 것까지 올리라고 하면 업로드 전에 취소한다 %#', async (opts) => {
    const { state, result } = await run(opts);
    expect(result).toBeInstanceOf(Error);
    expect(state.calls.some((c) => c.startsWith('PUT'))).toBe(false);
    expect(state.calls).toContain('POST /deploys/new/cancel');
    expect(state.published).toBe('old');
  });

  it.each([{ dropFn: 'sheets' }, { dropSchedule: true }])('배포 뒤 다른 것이 바뀌었으면 이전 배포로 되돌린다 %#', async (opts) => {
    const { state, result } = await run(opts);
    expect(result).toBeInstanceOf(Error);
    expect(state.published).toBe('old');
  });

  it('운영으로 지정되지 않으면 직접 지정한다', async () => {
    const { state, result } = await run({ notPublished: true });
    expect(result.id).toBe('new');
    expect(state.published).toBe('new');
  });

  it('준비하는 사이 다른 배포가 나가면 배포하지 않는다', async () => {
    const { state, api } = fakeNetlify();
    const before = await readLive(api);
    state.published = 'other';
    await expect(deployFunction(api, before, 'push', zip)).rejects.toThrow('다른 배포');
    expect(state.calls).not.toContain('POST /sites/s/deploys');
  });

  it('운영 상태를 제대로 못 읽으면 멈춘다', () => {
    expect(() => planDeploy({ ...live(), available_functions: [] }, files, 'push', digest)).toThrow();
    expect(() => planDeploy({ ...live(), available_functions: [{ n: 'push' }] }, files, 'push', digest)).toThrow();
    expect(() => planDeploy({ ...live(), function_schedules: undefined }, files, 'push', digest)).toThrow('예약');
    expect(() => planDeploy(live(), [], 'push', digest)).toThrow();
    expect(() => planDeploy(live(), files, 'sms', digest)).toThrow();
  });
});
