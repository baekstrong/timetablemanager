import { expect, it, vi } from 'vitest';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { publishNotice, readNotice } from './post-notice-file.js';

const dir = path.join(import.meta.dirname, 'notices');
const base = 'https://firestore.googleapis.com/v1/projects/p/databases/(default)/documents';
const notice = { id: 'notice-x', title: '제목', content: '본문', images: ['1.png', '2.png'] };
const upload = async file => ({ url: `https://res.cloudinary.com/${file}`, publicId: file, width: 1, height: 2 });

it.each(readdirSync(dir).filter(name => name.endsWith('.md')))('원고 %s를 올릴 수 있다', name => {
    const parsed = readNotice(path.join(dir, name));
    expect(parsed.title).toBeTruthy();
    expect(parsed.content.startsWith(parsed.title)).toBe(false);
});

it('이미 올린 공지는 사진 업로드도 쓰기도 하지 않는다', async () => {
    const api = vi.fn(async () => ({ name: 'exists' }));
    const up = vi.fn();
    expect(await publishNotice(notice, { api, base, upload: up })).toBe(false);
    expect(api).toHaveBeenCalledOnce();
    expect(up).not.toHaveBeenCalled();
});

it('사진 순서대로 새 글을 만들고 고정된 지난 관리자봇 공지만 같은 요청에서 고정 해제한다', async () => {
    const old = (id, pinned, deleted = false) => ({ document: { name: id, fields: { category: { stringValue: 'notice' }, pinned: { booleanValue: pinned }, deleted: { booleanValue: deleted } } } });
    const api = vi.fn(async (url, method) => method === 'GET' ? null : url.endsWith(':runQuery') ? [old('a', true), old('b', false), old('c', true, true), {}] : {});
    expect(await publishNotice(notice, { api, base, upload })).toBe(true);
    const { writes } = api.mock.calls.at(-1)[2];
    expect(writes).toHaveLength(2);
    expect(writes[0].update.name).toBe('projects/p/databases/(default)/documents/posts/notice-x');
    expect(writes[0].currentDocument).toEqual({ exists: false });
    expect(writes[0].update.fields.images.arrayValue.values.map(v => v.mapValue.fields.publicId.stringValue)).toEqual(['1.png', '2.png']);
    expect(writes[1]).toMatchObject({ update: { name: 'a' }, updateMask: { fieldPaths: ['pinned', 'updatedAt'] } });
});

it('사진 업로드가 실패하면 게시판을 바꾸지 않는다', async () => {
    const api = vi.fn(async () => null);
    await expect(publishNotice(notice, { api, base, upload: async () => { throw new Error('실패'); } })).rejects.toThrow('실패');
    expect(api).toHaveBeenCalledOnce();
});
