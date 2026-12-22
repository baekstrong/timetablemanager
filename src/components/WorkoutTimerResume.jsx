import { useEffect, useState } from 'react';
import { describeWorkoutTimer, openWorkoutTimer, readWorkoutTimer } from '../utils/workoutTimerResume';
import './WorkoutTimerResume.css';

const localToday = () => new Date().toLocaleDateString('sv-SE');
const snapshot = userName => ({ session: readWorkoutTimer(userName, localToday()), today: localToday(), now: Date.now() });

export default function WorkoutTimerResume({ userName, onOpen }) {
    const [{ session, today, now }, setView] = useState(() => snapshot(userName));
    useEffect(() => {
        const refresh = () => { if (document.visibilityState === 'visible') setView(snapshot(userName)); };
        refresh();
        const timer = setInterval(refresh, 1000);
        window.addEventListener('pageshow', refresh);
        document.addEventListener('visibilitychange', refresh);
        return () => {
            clearInterval(timer);
            window.removeEventListener('pageshow', refresh);
            document.removeEventListener('visibilitychange', refresh);
        };
    }, [userName]);
    if (!session) return null;
    return (
        <button type="button" className="workout-timer-resume" onClick={() => { openWorkoutTimer(userName, session); onOpen(); }}>
            <span><strong>{session.exercise}</strong> {describeWorkoutTimer(session, today, now)}</span>
            <b>이어서 하기</b>
        </button>
    );
}
