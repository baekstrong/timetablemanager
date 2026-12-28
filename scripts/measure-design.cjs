// 주요 화면을 작은 폰(320px)에서 띄워 디자인 숫자를 센다. 예시 데이터 화면만 쓰고 운영 서버에는 접속하지 않는다.
//
// 사용법(playwright 필요. 클라우드 작업 환경에는 있다):
//   npx vite --host 127.0.0.1 --port 5199 --strictPort &   → 뜬 뒤 →   node scripts/measure-design.cjs [--shot=사진폴더]
//
// 세는 것
//   넘침    : 글자 100%·150%에서 화면이 옆으로 밀리거나, 글자가 자기 칸이나 버튼 밖으로 잘린 곳
//   작은 글자: 화면에 보이는 12px 미만 글자
//   작은 버튼: 가로나 세로가 44px보다 작은 누르는 곳(글 안의 링크는 뺀다)
//   흐린 글자: 배경과의 명암비가 WCAG AA(보통 4.5, 큰 글자 3)보다 낮은 글자. 비활성 버튼과
//             브랜드색(코발트 #329BE7) 글자·바탕은 뺀다. 흐리게(opacity) 만든 것은 세지 못한다
//   글자 크기: 화면들에 쓰인 서로 다른 글자 크기 수 / 버튼 모서리: 서로 다른 버튼 모서리 둥글기 수
// 글자 150%는 각 요소의 글자 크기를 1.5배로 키운 것이라 실제 휴대폰의 큰 글자 설정과 똑같지는 않다.
const { chromium } = require('playwright');
const path = require('node:path');

const BASE = 'http://127.0.0.1:5199/timetablemanager/';
const shot = process.argv.find(arg => arg.startsWith('--shot='))?.split('=')[1];
const tap = name => page => page.getByRole('button', { name }).first().click();
const SCREENS = [
    { name: '수강생 내 수업', url: 'student-local-review.html', ready: '.student-class-week' },
    { name: '수강생 보강 시간표', url: 'student-local-review.html', ready: '.student-class-week', open: tap('보강 시간표') },
    { name: '수강생 홀딩·결석', url: 'student-local-review.html?page=holding', ready: '#root button' },
    { name: '수강생 내 정보', url: 'student-local-review.html?page=myinfo', ready: '#root button' },
    { name: '수강생 훈련일지', url: 'training-log-review.html', ready: '#calendar', now: '2026-12-28T10:00:00+09:00' },
    { name: '코치 오늘', url: 'ux-preview.html?role=coach', ready: '.today-lesson' },
    { name: '로그인', url: '', ready: 'input[type="password"]' },
];

// 검토용으로만 붙는 안내 줄은 실제 앱에 없으므로 뺀다.
const PREVIEW_ONLY = '.today-preview-toolbar, .slr-banner, .slr-tools, .slr-refresh, .slr-notice, #trainingReviewToolbar';

function inspect(previewOnly) {
    const visible = el => {
        if (el.closest(previewOnly)) return false;
        const box = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return box.width > 1 && box.height > 1 && style.visibility !== 'hidden' && Number(style.opacity) > 0 && el.checkVisibility();
    };
    const label = el => `${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/)[0]}` : el.tagName.toLowerCase()} "${(el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 18)}"`;
    const elements = [...document.body.querySelectorAll('*')].filter(visible);
    const texts = elements.filter(el => [...el.childNodes].some(node => node.nodeType === 3 && node.textContent.trim()));
    const inScroller = el => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX)) return true; return false; };

    const overflow = [];
    if (document.documentElement.scrollWidth > innerWidth + 1) overflow.push(`화면 전체가 옆으로 ${document.documentElement.scrollWidth - innerWidth}px 밀림`);
    for (const el of texts) {
        const style = getComputedStyle(el);
        // 말줄임표(…)로 일부러 줄인 글자는 뺀다.
        let ellipsis = false; for (let p = el; p; p = p.parentElement) ellipsis ||= getComputedStyle(p).textOverflow === 'ellipsis';
        if (ellipsis) continue;
        // 칸이 아니라 글자가 실제로 그려진 자리로 판단한다(칸 밖에 붙인 빨간 점 등은 세지 않게).
        const box = el.getBoundingClientRect();
        const lines = [...el.childNodes].filter(node => node.nodeType === 3 && node.textContent.trim()).flatMap(node => {
            const range = document.createRange(); range.selectNodeContents(node); return [...range.getClientRects()];
        });
        const out = !inScroller(el) && lines.some(line => line.right > innerWidth + 1 || line.left < -1);
        const cut = style.display !== 'inline' && lines.some(line => line.right > box.right + 2 || line.left < box.left - 2
            || /hidden|clip/.test(style.overflowY) && line.bottom > box.bottom + 4);
        if (out || cut) overflow.push(label(el));
    }

    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgba = color => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = color; canvas.fillRect(0, 0, 1, 1); const d = canvas.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
    const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3]));
    const luminance = c => c.map(v => v / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const faint = [];
    for (const el of texts) {
        if (el.closest(':disabled, [aria-disabled="true"]') || !/[\p{L}\p{N}]/u.test(el.innerText || '')) continue;
        const chain = []; for (let p = el; p; p = p.parentElement) chain.unshift(p);
        const back = chain.reduce((under, p) => over(rgba(getComputedStyle(p).backgroundColor), under), [255, 255, 255]);
        const style = getComputedStyle(el);
        const color = over(rgba(style.color), back);
        if ([color, back].some(c => c.every((v, i) => Math.abs(v - [50, 155, 231][i]) < 2))) continue; // 브랜드 코발트
        const [a, b] = [luminance(color), luminance(back)];
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        const size = parseFloat(style.fontSize);
        if (ratio < (size >= 24 || size >= 18.66 && Number(style.fontWeight) >= 700 ? 3 : 4.5)) faint.push(`${label(el)} ${ratio.toFixed(1)}`);
    }

    const buttons = elements.filter(el => el.matches('button, a[href], select, input:not([type="hidden"]), textarea, [role="button"]') && getComputedStyle(el).display !== 'inline');
    return {
        overflow, faint,
        small: texts.filter(el => parseFloat(getComputedStyle(el).fontSize) < 12).map(label),
        tight: buttons.filter(el => {
            const target = el.matches('input[type="checkbox"], input[type="radio"]') && el.closest('label') || el;
            const box = target.getBoundingClientRect();
            return box.width < 43.5 || box.height < 43.5;
        }).map(label),
        sizes: texts.map(el => getComputedStyle(el).fontSize),
        radii: buttons.filter(el => el.matches('button')).map(el => getComputedStyle(el).borderRadius),
    };
}
const enlarge = () => {
    const all = [...document.body.querySelectorAll('*')].map(el => [el, parseFloat(getComputedStyle(el).fontSize)]);
    for (const [el, size] of all) el.style.setProperty('font-size', `${size * 1.5}px`, 'important');
};

(async () => {
    const browser = await chromium.launch();
    const sizes = new Set(), radii = new Set();
    const total = { overflow: 0, small: 0, tight: 0, faint: 0 };
    for (const screen of SCREENS) {
        const context = await browser.newContext({ viewport: { width: 320, height: 700 }, serviceWorkers: 'block', timezoneId: 'Asia/Seoul', locale: 'ko-KR' });
        // 이 컴퓨터 밖으로 나가는 요청은 모두 막는다.
        await context.route(url => url.hostname !== '127.0.0.1', route => route.abort());
        if (screen.now) await context.clock.setFixedTime(new Date(screen.now)); // 오늘 날짜를 따르는 화면을 언제 재도 같게(다른 화면은 예시 날짜가 고정돼 있다)
        const page = await context.newPage();
        await page.goto(BASE + screen.url);
        await page.locator(screen.ready).first().waitFor({ timeout: 20000 });
        await page.waitForTimeout(1200);
        if (screen.open) { await screen.open(page); await page.waitForTimeout(800); }
        const file = suffix => path.join(shot, `${screen.name.replace(/\s/g, '-')}${suffix}.png`);
        if (shot) await page.screenshot({ path: file(''), fullPage: true });
        const normal = await page.evaluate(inspect, PREVIEW_ONLY);
        await page.evaluate(enlarge);
        await page.waitForTimeout(300);
        if (shot) await page.screenshot({ path: file('-150'), fullPage: true });
        const large = await page.evaluate(inspect, PREVIEW_ONLY);
        normal.sizes.forEach(size => sizes.add(size));
        normal.radii.forEach(radius => radii.add(radius));
        const found = { overflow: [...normal.overflow, ...large.overflow.map(item => `(150%) ${item}`)], small: normal.small, tight: normal.tight, faint: normal.faint };
        console.log(`\n■ ${screen.name}: 넘침 ${found.overflow.length} · 작은 글자 ${found.small.length} · 작은 버튼 ${found.tight.length} · 흐린 글자 ${found.faint.length}`);
        for (const [key, title] of [['overflow', '넘침'], ['small', '작은 글자'], ['tight', '작은 버튼'], ['faint', '흐린 글자']]) {
            total[key] += found[key].length;
            if (found[key].length) console.log(`  ${title}: ${[...new Set(found[key])].slice(0, 12).join(' / ')}`);
        }
        await context.close();
    }
    await browser.close();
    const byNumber = (a, b) => parseFloat(a) - parseFloat(b);
    console.log(`\n합계: 넘침 ${total.overflow} · 작은 글자 ${total.small} · 작은 버튼 ${total.tight} · 흐린 글자 ${total.faint}`);
    console.log(`글자 크기 ${sizes.size}가지: ${[...sizes].sort(byNumber).join(', ')}`);
    console.log(`버튼 모서리 ${radii.size}가지: ${[...radii].sort(byNumber).join(', ')}`);
})().catch(error => { console.error(error); process.exit(1); });
