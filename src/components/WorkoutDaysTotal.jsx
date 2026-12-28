import { useEffect, useState } from 'react';

const formatSince = date => {
    const [year, month, day] = date.split('-').map(Number);
    return `${year}년 ${month}월 ${day}일`;
};

// 화면의 다른 정보를 기다리게 하지 않고 따로 불러온다. 실패를 0회로 보여주지 않는다.
export default function WorkoutDaysTotal({ userName, load }) {
    const [state, setState] = useState({});
    const [retry, setRetry] = useState(0);
    const key = `${userName}/${retry}`;

    useEffect(() => {
        let cancelled = false;
        load(userName)
            .then(total => { if (!cancelled) setState({ key, total }); })
            .catch(error => {
                console.error('누적 운동일 조회 실패:', error);
                if (!cancelled) setState({ key, failed: true });
            });
        return () => { cancelled = true; };
    }, [userName, load, key]);

    const { total, failed } = state.key === key ? state : {};
    return (
        <div className="attendance-total" aria-live="polite">
            <div className="attendance-total-row">
                <span className="attendance-total-label">누적 운동일</span>
                {failed
                    ? <button type="button" className="attendance-total-retry" onClick={() => setRetry(value => value + 1)}>다시 불러오기</button>
                    : <span className="attendance-total-value">{total ? `${total.count}일` : '확인 중'}</span>}
            </div>
            <p className="attendance-total-note">
                {failed ? '누적 운동일을 불러오지 못했어요.' : <>
                    {total?.since && <>{formatSince(total.since)} 첫 기록부터 셌어요.<br /></>}
                    훈련일지를 쓴 날과 자율운동 출석을 하루 1일로 세요. 훈련일지를 쓰지 않은 수업은 빠져요.
                </>}
            </p>
        </div>
    );
}
