import { useEffect, useState } from 'react';
import { subscribeSentContracts } from '../services/firebaseService';
import { sentContractRows } from '../utils/sentContracts';
import './SentContracts.css';

// 코치가 보낸 재등록 계약서의 동의 여부. 수강생이 동의하면 바로 '동의 완료'로 바뀐다.
export default function SentContracts({ subscribe = subscribeSentContracts }) {
    const [contracts, setContracts] = useState([]);
    const [failed, setFailed] = useState(false);
    useEffect(() => subscribe(
        list => { setContracts(list); setFailed(false); },
        error => { console.error('보낸 계약서 확인 실패:', error); setFailed(true); },
    ), [subscribe]);

    if (failed) return <p className="sent-contracts" role="alert">보낸 재등록 계약서 상태를 불러오지 못했어요. 앱을 새로고침해 주세요.</p>;
    const rows = sentContractRows(contracts);
    if (!rows.length) return null;
    return <section className="sent-contracts" aria-label="보낸 재등록 계약서">
        <h2>보낸 재등록 계약서</h2>
        <ul aria-live="polite">{rows.map(row => <li key={row.id}>
            <strong>{row.name}</strong>
            <span className="sent-contracts-time">{row.sentText}</span>
            <span className={`sent-contracts-status ${row.pending ? 'pending' : 'agreed'}`}>{row.statusText}</span>
        </li>)}</ul>
    </section>;
}
