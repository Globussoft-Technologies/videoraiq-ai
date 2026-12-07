import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { authFetch } from '@/utils/refreshAuth';
import { watchSubscriptionRecovery } from '@/utils/subscriptionRecoveryNotifications';

export default function SubscriptionRecoveryNotifier() {
  const seen = useRef(new Set());
  useEffect(() => watchSubscriptionRecovery({
    seen: seen.current,
    showError: (title, options) => toast.error(title, options),
    fetchStatus: async signal => {
      const response = await authFetch(`${import.meta.env.VITE_BACKEND}/auth/subscription-recovery`, { signal });
      if (!response.ok) throw new Error('Recovery status unavailable');
      return response.json();
    },
  }), []);
  return null;
}
