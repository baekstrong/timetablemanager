import { collection, doc, getDocsFromServer, serverTimestamp, updateDoc, deleteDoc } from 'firebase/firestore';
import { db } from '../config/firebase';

export async function getConsultations() {
    if (!db) throw new Error('상담 요청을 불러올 수 없습니다.');
    const snapshot = await getDocsFromServer(collection(db, 'recruitmentConsultations'));
    return snapshot.docs.map(d => ({ ...d.data(), id: d.id }))
        .sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending') || (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
}

export const completeConsultation = id => updateDoc(doc(db, 'recruitmentConsultations', id), {
    status: 'completed', updatedAt: serverTimestamp(),
});
export const deleteConsultation = id => deleteDoc(doc(db, 'recruitmentConsultations', id));
