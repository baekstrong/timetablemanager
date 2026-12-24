/**
 * 사진 포함 업데이트 공지 게시 — GitHub Actions(.github/workflows/notice.yml)가 배포 성공 뒤 실행한다.
 * 백관장이 문구를 승인하고 원고 PR을 병합한 것만 올라간다.
 *
 * 사용법: node scripts/post-notice-file.js scripts/notices/YYYY-MM-DD-이름.md [--dry-run]
 * 원고: 1행 = 제목, 2행부터 = 본문 그대로. 사진: 같은 이름의 -1.png, -2.png … (최대 5장, 번호순)
 *
 * 게시글 문서 id를 파일 이름으로 고정해 다시 실행해도 두 번 올라가지 않는다.
 * 지난 관리자봇 공지는 지우지 않고 상단 고정만 푼다(post-update-notice.js --unpin-old와 같음).
 */
import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { GoogleAuth } from 'google-auth-library';
import { assertPostable } from './post-newsletter.js';

const MAX_IMAGES = 5; // src/components/board/PostForm.jsx와 같게

export function readNotice(file) {
    const slug = path.basename(file, '.md');
    if (!/^\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/.test(slug)) throw new Error(`원고 이름 형식이 다릅니다: ${slug}`);
    const [first, ...rest] = readFileSync(file, 'utf-8').split('\n');
    const title = first.trim();
    const content = rest.join('\n').trim();
    assertPostable(title, content);
    const imageAt = n => path.join(path.dirname(file), `${slug}-${n}.png`);
    const images = [];
    while (existsSync(imageAt(images.length + 1))) images.push(imageAt(images.length + 1));
    if (images.length > MAX_IMAGES) throw new Error(`사진은 최대 ${MAX_IMAGES}장입니다.`);
    return { id: `notice-${slug}`, title, content, images };
}

async function uploadImage(file) {
    const cloud = process.env.VITE_CLOUDINARY_CLOUD_NAME;
    const preset = process.env.VITE_CLOUDINARY_UPLOAD_PRESET;
    if (!cloud || !preset) throw new Error('Cloudinary 환경변수가 없습니다.');
    const form = new FormData();
    form.append('file', new Blob([readFileSync(file)], { type: 'image/png' }), path.basename(file));
    form.append('upload_preset', preset);
    form.append('folder', 'board');
    const res = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/image/upload`, { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(`사진 업로드 실패: ${data?.error?.message}`);
    return { url: data.secure_url, publicId: data.public_id, width: data.width, height: data.height };
}

const str = v => ({ stringValue: v });
const bool = v => ({ booleanValue: v });

/** 이미 올린 공지면 아무것도 쓰지 않고 false. 사진을 모두 올린 뒤에만 게시판을 건드린다. */
export async function publishNotice(notice, { api, base, upload = uploadImage, now = new Date() }) {
    if (await api(`${base}/posts/${notice.id}`, 'GET')) return false;
    const images = [];
    for (const file of notice.images) images.push(await upload(file));
    const at = { timestampValue: now.toISOString() };

    const rows = await api(`${base}:runQuery`, 'POST', { structuredQuery: {
        from: [{ collectionId: 'posts' }],
        where: { fieldFilter: { field: { fieldPath: 'author' }, op: 'EQUAL', value: str('관리자봇') } },
    } });
    const pinned = rows.map(row => row.document).filter(doc => doc && !doc.fields?.deleted?.booleanValue
        && doc.fields?.category?.stringValue === 'notice' && doc.fields?.pinned?.booleanValue === true);

    // 새 글 등록과 지난 공지 고정 해제를 한 번에 — 하나라도 실패하면 아무것도 바뀌지 않는다.
    await api(`${base}:commit`, 'POST', { writes: [
        {
            update: {
                name: `${base.split('/v1/')[1]}/posts/${notice.id}`,
                fields: {
                    title: str(notice.title), content: str(notice.content), category: str('notice'),
                    author: str('관리자봇'), isCoach: bool(true), pinned: bool(true), isUpdateNotice: bool(true),
                    images: { arrayValue: { values: images.map(i => ({ mapValue: { fields: {
                        url: str(i.url), publicId: str(i.publicId),
                        width: { integerValue: String(i.width) }, height: { integerValue: String(i.height) },
                    } } })) } },
                    likes: { arrayValue: { values: [] } }, commentCount: { integerValue: '0' },
                    deleted: bool(false), createdAt: at, updatedAt: at,
                },
            },
            currentDocument: { exists: false },
        },
        ...pinned.map(doc => ({
            update: { name: doc.name, fields: { pinned: bool(false), updatedAt: at } },
            updateMask: { fieldPaths: ['pinned', 'updatedAt'] },
            currentDocument: { exists: true },
        })),
    ] });
    return true;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
    const file = process.argv.slice(2).find(arg => !arg.startsWith('--'));
    if (!file) throw new Error('사용법: node scripts/post-notice-file.js <원고.md> [--dry-run]');
    const notice = readNotice(file);
    if (process.argv.includes('--dry-run')) {
        console.log(`${notice.title}\n(본문 ${notice.content.length}자, 사진 ${notice.images.length}장)\n\n${notice.content}`);
        process.exit(0);
    }
    const keyFile = path.join(import.meta.dirname, '..', 'firebase-admin-key.json');
    const { project_id: projectId } = JSON.parse(readFileSync(keyFile, 'utf-8'));
    const client = await new GoogleAuth({ keyFile, scopes: ['https://www.googleapis.com/auth/datastore'] }).getClient();
    const { token } = await client.getAccessToken();
    const api = async (url, method, body) => {
        const res = await fetch(url, {
            method,
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: body ? JSON.stringify(body) : undefined,
        });
        if (method === 'GET' && res.status === 404) return null;
        if (!res.ok) throw new Error(`${method} ${res.status}: ${await res.text()}`);
        return res.json();
    };
    const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
    console.log(await publishNotice(notice, { api, base })
        ? `✅ 공지 게시 완료: "${notice.title}" (${notice.id}, 사진 ${notice.images.length}장)`
        : `이미 올린 공지입니다: ${notice.id}`);
    process.exit(0);
}
