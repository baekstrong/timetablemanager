// 훈련일지를 보고 있을 때도 재등록 계약서가 오면 바로 알린다(수강생 본인만). 동의는 메인 앱의 계약서 화면에서 한다.
// '나중에'는 메인 앱 팝업(src/utils/courseNoticeSession.js)과 같은 sessionStorage 값을 쓴다 — 한쪽에서 미루면 다른 쪽도 이번 실행 동안 숨긴다.
const STORAGE_KEY = 'contract_notice_session';
let stop = null;
let current = null;
const dismissedNow = new Set(); // sessionStorage를 못 쓰는 환경 대비

function dismissedIds() {
    try {
        const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || '[]');
        return new Set([...(Array.isArray(saved) ? saved : []), ...dismissedNow]);
    } catch { return dismissedNow; }
}

function dismiss(id) {
    const ids = dismissedIds();
    ids.add(id);
    dismissedNow.add(id);
    try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify([...ids])); } catch { /* 이번 화면에서만 숨긴다 */ }
}

function hide() { document.getElementById('contractNotice')?.remove(); }

function show(id) {
    hide();
    const notice = document.createElement('div');
    notice.id = 'contractNotice';
    notice.setAttribute('role', 'alert');
    const banner = document.getElementById('impersonationBanner');
    notice.style.cssText = `position:fixed;top:calc(${(banner?.offsetHeight || 0) + 8}px + env(safe-area-inset-top,0px));left:10px;right:10px;z-index:900;max-width:520px;margin:0 auto;padding:14px 16px;border:1px solid #329BE7;border-radius:12px;background:#fff;color:rgba(0,0,0,.85);font-size:15px`;
    const title = document.createElement('strong');
    title.textContent = '재등록 계약서가 도착했어요';
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;margin-top:10px';
    const button = (label, style, onClick) => {
        const element = document.createElement('button');
        element.type = 'button';
        element.textContent = label;
        element.style.cssText = `flex:1;min-height:44px;border-radius:8px;font-size:14px;font-weight:700;${style}`;
        element.addEventListener('click', onClick);
        row.append(element);
    };
    button('나중에', 'border:1px solid #EFEFF0;background:#fff;color:rgba(0,0,0,.6)', () => { dismiss(id); hide(); });
    button('계약서 확인하기', 'border:0;background:#329BE7;color:#fff', () => { dismiss(id); hide(); window.bottomNavNavigate('contractView'); });
    notice.append(title, row);
    document.body.append(notice);
}

export function syncContractNotice(db, userName) {
    if (current === (userName || null)) return;
    stop?.();
    stop = null;
    current = userName || null;
    hide();
    if (!db || !current) return;
    stop = db.collection('renewalContracts')
        .where('studentName', '==', current).where('status', '==', 'pending')
        .onSnapshot({ includeMetadataChanges: true }, snapshot => {
            // 기기에 남은 옛 결과로 이미 동의한 계약서를 다시 띄우지 않는다.
            if (snapshot.metadata?.fromCache) return;
            const contract = snapshot.docs.find(doc => !dismissedIds().has(doc.id));
            if (contract) show(contract.id);
            else hide();
        }, error => console.warn('계약서 확인 실패:', error));
}
