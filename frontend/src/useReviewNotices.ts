import { useEffect } from 'react';
import { refreshInbox, write } from './api';

// Only acknowledge records actually displayed on a successfully loaded review page.
export function useReviewNotices(kind: 'report' | 'organizer' | 'claim' | 'merge', ids: number[], ready: boolean) {
  const key = [...new Set(ids)].sort((a, b) => a - b).join(',');
  useEffect(() => {
    if (!ready || !key) return;
    let inFlight = false;
    let done = false;
    async function mark() {
      if (document.visibilityState !== 'visible' || inFlight || done) return;
      inFlight = true;
      try {
        const records = key.split(',').map(Number);
        for (let offset = 0; offset < records.length; offset += 200) {
          await write('/admin/notices/read-reviewed?kind=' + kind, 'POST', records.slice(offset, offset + 200));
        }
        done = true;
        refreshInbox();
      } catch {
        // Retry on focus/visibility change; failed requests must not claim success.
      } finally {
        inFlight = false;
      }
    }
    void mark();
    window.addEventListener('focus', mark);
    document.addEventListener('visibilitychange', mark);
    return () => {
      window.removeEventListener('focus', mark);
      document.removeEventListener('visibilitychange', mark);
    };
  }, [kind, key, ready]);
}
