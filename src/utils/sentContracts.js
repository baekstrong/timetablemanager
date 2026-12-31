const toDate = value => value?.toDate?.() || null;
const time = date => `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
const when = (date, now) => date.toDateString() === now.toDateString()
    ? time(date) : `${date.getMonth() + 1}/${date.getDate()} ${time(date)}`;

// 코치 화면에 띄울 보낸 재등록 계약서: 동의 대기는 언제 보냈든 전부, 동의 완료는 오늘 동의한 것만.
export function sentContractRows(contracts, now = new Date()) {
    return contracts
        .map(contract => ({ ...contract, sent: toDate(contract.createdAt), agreed: toDate(contract.agreedAt) }))
        .filter(({ status, agreed }) => status === 'pending'
            || (status === 'agreed' && agreed?.toDateString() === now.toDateString()))
        .sort((a, b) => (b.sent?.getTime() || 0) - (a.sent?.getTime() || 0))
        .map(({ id, studentName, status, sent, agreed }) => ({
            id, name: studentName, pending: status === 'pending',
            sentText: sent ? `${when(sent, now)} 보냄` : '',
            statusText: status === 'pending' ? '동의 대기' : `동의 완료 ${time(agreed)}`,
        }));
}
