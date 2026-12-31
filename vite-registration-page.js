// 신규 신청 링크(…/?register=true)는 처음 접속한 신청자의 휴대폰에서 열린다. 앱 본체를 받지 않게
// index.html 하나에 두 화면의 파일 목록을 넣고, 주소를 보고 한쪽만 받는다. 신청 화면이면 첫 조회도 파일과 동시에 시작한다.
import { loadEnv } from 'vite';
import { publicRequests, sheetsUrlFrom, PREFETCHED } from './src/registration/publicRequests.js';

const IS_REGISTRATION = "new URLSearchParams(location.search).get('register')==='true'";
// HTML 안의 스크립트 글자열로 넣어도 닫는 태그로 읽히지 않게 한다
const literal = value => JSON.stringify(value).replaceAll('<', '\\u003c');
const ASSET_TAG = /[ \t]*<(?:script type="module"[^>]*><\/script|link rel="(?:modulepreload|stylesheet)"[^>]*|script src="https:\/\/accounts\.google\.com[^>]*><\/script)>\n?/g;

const SHELL = '<div class="reg-wizard"><main class="reg-wizard-inner recruitment-picker"><header class="reg-header"><div class="recruitment-brand">근력학교</div><h1 class="reg-title">신규 수강 신청</h1></header>'
    + '<div class="reg-body"><p>입학을 희망하는 달을 선택해주세요.</p><p class="recruitment-muted" role="status">모집 정보를 확인하고 있습니다.</p></div></main></div>';

const prefetchScript = requests => `var q=${literal(Object.fromEntries(PREFETCHED.map(name => [name, requests[name]])))};window.__registrationPrefetch={};`
    + 'Object.keys(q).forEach(function(k){var c=new AbortController();setTimeout(function(){c.abort()},20000);'
    + 'var p=fetch(q[k][0],Object.assign({signal:c.signal},q[k][1])).then(function(r){if(!r.ok)throw new Error(r.status);return r.json()});'
    + 'p.catch(function(){});window.__registrationPrefetch[k]={at:Date.now(),response:p}});';

/** 두 HTML의 파일 태그를 합쳐 주소에 맞는 쪽만 쓰게 한다. */
export function mergeRegistrationPage(indexHtml, registrationHtml, requests) {
    const tags = html => (html.match(ASSET_TAG) || []).map(tag => tag.trim()).join('');
    const main = tags(indexHtml);
    const registration = tags(registrationHtml);
    if (!main.includes('type="module"') || !registration.includes('type="module"')) throw new Error('신청 화면 합치기: 진입 파일을 찾지 못했습니다.');
    // document.write로 넣은 태그는 원래부터 HTML에 있던 것과 똑같이(화면을 그리기 전에 스타일을, 다 읽은 뒤 코드를) 처리된다
    const head = `  <script>if(${IS_REGISTRATION}){${prefetchScript(requests)}document.write(${literal(registration)})}else{document.write(${literal(main)})}</script>\n`;
    const body = `<div id="root"></div>\n  <script>if(${IS_REGISTRATION})document.getElementById('root').innerHTML=${literal(SHELL)}</script>`;
    // 바꿀 글에 $가 들어 있어도 그대로 넣도록 함수로 바꾼다
    return indexHtml.replace(ASSET_TAG, '').replace('</head>', () => `${head}</head>`).replace('<div id="root"></div>', () => body);
}

export default function registrationPage() {
    let config;
    let requests;
    return {
        name: 'registration-page',
        enforce: 'post',
        config: () => ({ build: { rollupOptions: { input: { index: 'index.html', register: 'register.html' } } } }),
        configResolved(resolved) {
            config = resolved;
            const env = loadEnv(config.mode, config.envDir || config.root, 'VITE_');
            requests = publicRequests({ projectId: env.VITE_FIREBASE_PROJECT_ID, sheetsUrl: sheetsUrlFrom(env, config.command === 'build') });
        },
        // 개발 서버: 미리 부르기 없이 진입 파일만 고른다
        transformIndexHtml: {
            order: 'post',
            handler(html, { server, path }) {
                if (!server || path !== '/index.html') return html;
                return html.replace(/<script type="module" src="[^"]*src\/main\.jsx[^"]*"><\/script>/,
                    `<script type="module">import(${IS_REGISTRATION}?'${config.base}src/registration/main.jsx':'${config.base}src/main.jsx')</script>`);
            },
        },
        generateBundle(_, bundle) {
            bundle['index.html'].source = mergeRegistrationPage(String(bundle['index.html'].source), String(bundle['register.html'].source), requests);
            delete bundle['register.html']; // 합치는 재료로만 쓴다. 신청 링크는 기존 주소 하나
        },
    };
}
