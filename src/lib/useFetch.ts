import { useEffect, useState } from "react";

export interface FetchState<T> {
  data: T | undefined;
  error: Error | undefined;
  loading: boolean;
}

interface Stored<T> {
  data: T | undefined;
  error: Error | undefined;
  /** Request the state belongs to; undefined before the first answer. */
  key: string | undefined;
  scope: string | undefined;
}

/**
 * Load once per `key`; the previous request is aborted when the key changes.
 *
 * `scope` names the thing the data describes and defaults to `key`. While the next
 * request loads, the previous data stays visible only within the same scope: paging
 * through one address passes `scope` to avoid a layout jump, and opening another
 * address starts empty instead of showing the last one's balance under a new title.
 * It also stays after a failed request (a pager still needs its total), so a list that
 * passes `scope` must check `error` before it shows `data`.
 */
export function useFetch<T>(key: string, fn: (signal: AbortSignal) => Promise<T>, scope: string = key): FetchState<T> {
  const [stored, setStored] = useState<Stored<T>>({ data: undefined, error: undefined, key: undefined, scope: undefined });

  useEffect(() => {
    const ctrl = new AbortController();
    fn(ctrl.signal).then(
      (data) => {
        if (!ctrl.signal.aborted) setStored({ data, error: undefined, key, scope });
      },
      (error: unknown) => {
        if (ctrl.signal.aborted) return;
        setStored((s) => ({ data: s.scope === scope ? s.data : undefined, error: error as Error, key, scope }));
      },
    );
    return () => ctrl.abort();
    // `fn` is recreated on every render; `key` identifies the request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Decided during render, so not even the first frame after a key change is stale.
  const answered = stored.key === key;
  return {
    data: stored.scope === scope ? stored.data : undefined,
    error: answered ? stored.error : undefined,
    loading: !answered,
  };
}
