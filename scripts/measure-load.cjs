// 느린 휴대폰(4배 느린 CPU·1.6Mbps·지연 150ms) 조건으로 메인 앱 파일을 받는 시간을 잰다.
// 로그인·서버 응답 시간은 포함하지 않는다. 다른 날과 비교하려면 같은 스크립트로 잴 것.
// 사용법: npm run build && npx vite preview --port 5199 --host 127.0.0.1 &  →  node scripts/measure-load.cjs
const { chromium } = require('playwright');

const url = process.argv[2] || 'http://127.0.0.1:5199/timetablemanager/';
(async () => {
    const browser = await chromium.launch();
    const times = [];
    let kb = 0;
    for (let i = 0; i < 3; i++) {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        await cdp.send('Network.enable');
        await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 200000, uploadThroughput: 90000 });
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        await page.goto(url, { waitUntil: 'load', timeout: 20000 });
        const result = await page.evaluate(() => ({
            ms: performance.timing.loadEventStart - performance.timing.navigationStart,
            kb: performance.getEntriesByType('resource').reduce((sum, entry) => sum + entry.transferSize, 0) / 1024,
        }));
        times.push(result.ms);
        kb = Math.round(result.kb);
        await context.close();
    }
    await browser.close();
    times.sort((a, b) => a - b);
    console.log(`중앙값 ${times[1]}ms (${times.join(', ')}), 받은 파일 ${kb}KB`);
})().catch(error => { console.error(error); process.exit(1); });
