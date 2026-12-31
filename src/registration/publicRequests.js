// 신규 신청 화면(로그인 없음)의 첫 조회. 화면 코드(publicApi)와 index.html에 심는 미리 부르기(vite-registration-page.js)가
// 같은 주소·본문을 쓰도록 한 곳에 둔다. 브라우저의 사전 확인 요청(왕복 1회)이 붙지 않게 사용자 지정 헤더를 쓰지 않고 본문은 text/plain으로 보낸다.
export const documentsUrl = projectId => `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
// 문자 함수는 시트 함수와 같은 주소의 이웃이다(…/functions/sheets → …/functions/sms, 로컬은 :5001 → :5001/sms)
export const smsUrl = (sheetsUrl, name) => `${sheetsUrl.replace(/\/sheets\/?$/, '')}/sms/${name}`;
export const sheetsUrlFrom = (env, prod) => env.VITE_FUNCTIONS_URL || (prod ? '/.netlify/functions/sheets' : 'http://localhost:5001');
export const textPost = body => ({ method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) });

export function publicRequests({ projectId, sheetsUrl }) {
    const documents = documentsUrl(projectId);
    return {
        // 한 달에 문서 하나(작음). 이름 역순 정렬은 운영에서 색인이 없어 거부된다.
        months: [`${documents}/recruitmentMonths?pageSize=300`],
        // 조건 검색(runQuery)은 POST라 운영에서 브라우저가 부르면 GET보다 0.8초쯤 더 걸렸다. 목록을 GET으로 받아 화면에서 거른다.
        entrances: [`${documents}/entranceClasses?pageSize=300`],
        disabled: [`${documents}/disabledClasses?pageSize=300`],
        occupancy: [`${sheetsUrl}/occupancy`],
        faqs: [`${documents}/registrationFAQ?pageSize=300`],
        settings: [smsUrl(sheetsUrl, 'settings'), textPost({})],
    };
}

/** 링크를 열자마자(화면 코드를 받기 전에) 부르는 것 */
export const PREFETCHED = ['months', 'entrances', 'disabled', 'occupancy'];
