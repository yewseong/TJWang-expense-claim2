import { useEffect, useState } from 'react';
import { fetchAuthenticatedBlobUrl } from '../services/db';

export function useAuthenticatedObjectUrl(apiPath: string | null | undefined): {
  objectUrl: string | null;
  loading: boolean;
  error: boolean;
} {
  const [state, setState] = useState<{
    objectUrl: string | null;
    loading: boolean;
    error: boolean;
  }>({
    objectUrl: null,
    loading: Boolean(apiPath),
    error: false,
  });

  useEffect(() => {
    if (!apiPath) {
      setState({ objectUrl: null, loading: false, error: false });
      return;
    }

    if (apiPath.startsWith('data:') || apiPath.startsWith('blob:')) {
      setState({ objectUrl: apiPath, loading: false, error: false });
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;
    setState({ objectUrl: null, loading: true, error: false });

    fetchAuthenticatedBlobUrl(apiPath)
      .then(({ url }) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setState({ objectUrl: url, loading: false, error: false });
      })
      .catch(() => {
        if (!cancelled) {
          setState({ objectUrl: null, loading: false, error: true });
        }
      });

    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [apiPath]);

  return state;
}
