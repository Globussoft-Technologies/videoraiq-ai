import { useEffect, useMemo, useState } from 'react';
import { subscribeCamerasStatus } from '../helpers/cameraStatus';

/**
 * Streaming counterpart to `useApi(() => getCamerasStatus(ids), ..., { pollMs })`.
 * Subscribes to each site's camera status and exposes the reachable sites.
 */
export function useCameraStatusStream(targets, { enabled = true } = {}) {
  const normalizedTargets = useMemo(
    () => (Array.isArray(targets) ? targets.filter(Boolean) : [targets].filter(Boolean)),
    [targets]
  );
  const targetsKey = normalizedTargets.map((target) => {
    if (typeof target === 'string') return target;
    const id = target?.id || target?.localChannelId || target?._id || target?.channelId || '';
    const domain =
      target?.nvrId?.domain ||
      target?.nvr?.domain ||
      target?.nvrData?.domain ||
      target?.domain ||
      '';
    return `${id}@${domain}`;
  }).join(',');
  const [result, setResult] = useState({ key: null, data: null });
  const [loading, setLoading] = useState(enabled && normalizedTargets.length > 0);
  const [error, setError] = useState(null);

  useEffect(() => {
    setResult({ key: null, data: null });
    setError(null);
    if (!enabled || !normalizedTargets.length) {
      setLoading(false);
      return undefined;
    }

    setLoading(true);
    return subscribeCamerasStatus(normalizedTargets, (data, error) => {
      setResult({ key: targetsKey, data });
      setLoading(false);
      setError(error);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetsKey, enabled]);

  return { data: result.key === targetsKey && enabled ? result.data : null, loading, error };
}
