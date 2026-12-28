import { useEffect, useState } from 'react';
import ReviewModal from '../features/today/ReviewModal';
import { acknowledgeWorkoutDays, checkWorkoutDaysCelebration } from '../services/workoutDaysService';
import { workoutDaysMessage } from '../../public/shared/workoutDays.js';
import './WorkoutDaysCelebration.css';

const SERVICES = { check: checkWorkoutDaysCelebration, acknowledge: acknowledgeWorkoutDays };
const CONFETTI = Array.from({ length: 14 }, (_, index) => index);

export function WorkoutDaysModal({ count, onClose }) {
    const { special, title, text } = workoutDaysMessage(count);
    return <ReviewModal title={title} onClose={onClose}>
        <div className={`workout-days-modal${special ? ' workout-days-special' : ''}`}>
            {special && <div className="workout-days-confetti" aria-hidden="true">{CONFETTI.map(index => <i key={index} />)}</div>}
            <span className="workout-days-icon" aria-hidden="true">{special ? '🏆' : '🎉'}</span>
            <strong>{count}일</strong>
            <p>{text}</p>
            <button type="button" className="today-button today-button-primary" onClick={onClose}>좋았어! 💪</button>
        </div>
    </ReviewModal>;
}

// 훈련일지 저장 직후 축하는 훈련일지(records.js)가 띄운다. 여기서는 자율운동 출석 등으로 채운 횟수를 알린다.
// hold: 다른 팝업(계약서·성장 정보)이 먼저 보여야 하는 동안 미룬다.
export default function WorkoutDaysCelebration({ userName, hold = false, services = SERVICES }) {
    const [count, setCount] = useState(null);

    useEffect(() => {
        let cancelled = false;
        const check = () => {
            if (document.visibilityState !== 'visible') return;
            services.check(userName)
                .then(reached => { if (!cancelled && reached) setCount(reached); })
                .catch(error => console.warn('누적 운동일 축하 확인 실패:', error));
        };
        check();
        document.addEventListener('visibilitychange', check);
        return () => { cancelled = true; document.removeEventListener('visibilitychange', check); };
    }, [userName, services]);

    if (!count || hold) return null;
    const close = () => {
        setCount(null);
        services.acknowledge(userName, count).catch(error => console.warn('누적 운동일 확인 저장 실패:', error));
    };
    return <WorkoutDaysModal count={count} onClose={close} />;
}
