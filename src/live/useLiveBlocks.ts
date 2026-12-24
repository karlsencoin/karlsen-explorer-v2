import { useEffect, useRef, useState } from "react";
import { defaultFeed, type FeedStatus, type LiveBlock, type LiveFeed, type LiveTx } from "./feed";

export interface LiveState {
  blocks: LiveBlock[]; // newest first
  txs: LiveTx[]; // newest first
  /** Non-coinbase only. Kept apart, because the coinbase of every block would push them out of `txs` within two minutes. */
  transfers: LiveTx[]; // newest first
  status: FeedStatus;
}

/**
 * Adds `incoming` to `current`: each transaction once (parallel blocks often carry the
 * same one, and a reconnect replays recent blocks), newest first. Sorting instead of
 * prepending keeps replayed ones from landing above newer rows.
 */
export function mergeTxs(current: LiveTx[], incoming: LiveTx[], keep: number): LiveTx[] {
  const known = new Set(current.map((t) => t.id));
  const fresh = incoming.filter((t) => !known.has(t.id) && known.add(t.id));
  if (!fresh.length) return current;
  return [...fresh, ...current].sort((a, b) => b.timeMs - a.timeMs).slice(0, keep);
}

/**
 * Keeps the newest `keep` blocks and transactions from the feed.
 * While `paused`, incoming data is buffered and applied on resume, so the
 * visible rows stop moving but nothing is lost.
 */
export function useLiveBlocks(paused: boolean, keep = 20, feed: LiveFeed = defaultFeed): LiveState {
  const [state, setState] = useState<LiveState>({ blocks: [], txs: [], transfers: [], status: "connecting" });
  const pending = useRef<LiveBlock[]>([]);
  const pendingTransfers = useRef<LiveTx[]>([]);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const apply = (incoming: LiveBlock[]) => {
    setState((s) => {
      const known = new Set(s.blocks.map((b) => b.hash));
      const fresh = incoming.filter((b) => !known.has(b.hash));
      if (!fresh.length) return s;
      const byScore = (a: LiveBlock, b: LiveBlock) =>
        a.blueScore === b.blueScore ? b.timeMs - a.timeMs : a.blueScore > b.blueScore ? -1 : 1;
      const blocks = [...fresh, ...s.blocks].sort(byScore).slice(0, keep);
      const freshTxs = [...fresh].sort(byScore).flatMap((b) => [...b.txs].reverse());
      return {
        ...s,
        blocks,
        txs: mergeTxs(s.txs, freshTxs, keep * 5),
        transfers: mergeTxs(s.transfers, freshTxs.filter((t) => !t.coinbase), keep * 5),
      };
    });
  };

  const applyTransfers = (incoming: LiveTx[]) =>
    setState((s) => {
      const transfers = mergeTxs(s.transfers, incoming, keep * 5);
      return transfers === s.transfers ? s : { ...s, transfers };
    });

  useEffect(
    () =>
      feed.subscribe(
        (blocks) => {
          if (pausedRef.current) pending.current.push(...blocks);
          else apply(blocks);
        },
        (status) => setState((s) => (s.status === status ? s : { ...s, status })),
        (transfers) => {
          if (pausedRef.current) pendingTransfers.current.push(...transfers);
          else applyTransfers(transfers);
        },
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [feed, keep],
  );

  useEffect(() => {
    if (!paused && pendingTransfers.current.length) {
      const buffered = pendingTransfers.current;
      pendingTransfers.current = [];
      applyTransfers(buffered);
    }
    if (!paused && pending.current.length) {
      const buffered = pending.current;
      pending.current = [];
      apply(buffered);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused]);

  return state;
}
