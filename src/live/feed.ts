import { api, API_BASE } from "../api/client";
import type { Block } from "../api/types";
import { toBigInt } from "../lib/format";

// Live block/transaction stream.
//
// The UI only depends on the LiveFeed interface. The default is SseFeed, which
// reads karlsen-explorer-api's /live/stream (one shared node subscription on the
// server, batched blocks). PollingFeed remains as a fallback (VITE_LIVE_MODE=poll).

export interface LiveTx {
  id: string;
  blockHash: string;
  timeMs: number;
  amountSompi: bigint; // sum of outputs
  to: string; // first output address
  outputs: number;
  coinbase: boolean;
}

export interface LiveBlock {
  hash: string;
  timeMs: number;
  blueScore: bigint;
  daaScore: bigint;
  txCount: number;
  /**
   * When this explorer received the block (ms). The block's own timestamp is set by
   * the miner when it takes the template, so it is typically 0.3-3 s older than the
   * moment the block reaches us. Unset for blocks from the initial snapshot.
   */
  seenMs?: number;
  /** Unknown (undefined) for blocks from the stream: chain status is decided later. */
  isChainBlock?: boolean;
  txs: LiveTx[];
}

export type FeedStatus = "connecting" | "live" | "degraded";

export interface LiveFeed {
  /**
   * Delivers batches of new blocks, oldest first. `onTransfers` gets recent
   * non-coinbase transactions that may be older than any delivered block.
   * Returns an unsubscribe function.
   */
  subscribe(
    onBlocks: (blocks: LiveBlock[]) => void,
    onStatus: (s: FeedStatus) => void,
    onTransfers?: (txs: LiveTx[]) => void,
  ): () => void;
}

export function toLiveBlock(b: Block): LiveBlock {
  const hash = b.verboseData.hash;
  const timeMs = Number(b.header.timestamp);
  const txs: LiveTx[] = (b.transactions ?? []).map((t) => ({
    id: t.verboseData.transactionId,
    blockHash: hash,
    timeMs,
    amountSompi: t.outputs.reduce((acc, o) => acc + toBigInt(o.amount), 0n),
    to: t.outputs[0]?.verboseData.scriptPublicKeyAddress ?? "",
    outputs: t.outputs.length,
    coinbase: t.inputs.length === 0,
  }));
  return {
    hash,
    timeMs,
    blueScore: toBigInt(b.header.blueScore),
    daaScore: toBigInt(b.header.daaScore),
    txCount: b.verboseData.transactionIds.length,
    isChainBlock: b.verboseData.isChainBlock,
    txs,
  };
}

/**
 * Interim feed: polls the DAG tips and fetches unseen blocks.
 * Good enough at 1 BPS; the streaming endpoint is required before 10 BPS.
 */
export class PollingFeed implements LiveFeed {
  constructor(
    private readonly intervalMs = 1000,
    private readonly maxFetchPerTick = 10,
  ) {}

  subscribe(onBlocks: (blocks: LiveBlock[]) => void, onStatus: (s: FeedStatus) => void): () => void {
    const seen = new Set<string>();
    const seenOrder: string[] = [];
    let stopped = false;
    let timer: number | undefined;
    let failures = 0;
    onStatus("connecting");

    const remember = (h: string) => {
      seen.add(h);
      seenOrder.push(h);
      if (seenOrder.length > 2000) seen.delete(seenOrder.shift()!);
    };

    const tick = async () => {
      if (stopped) return;
      if (!document.hidden) {
        try {
          const dag = await api.blockdag();
          const candidates = [...new Set([...dag.tipHashes, dag.sink, ...dag.virtualParentHashes])].filter(
            (h) => h && !seen.has(h),
          );
          const batch = candidates.slice(0, this.maxFetchPerTick);
          batch.forEach(remember);
          const blocks = (
            await Promise.allSettled(batch.map((h) => api.block(h, true)))
          ).flatMap((r) => (r.status === "fulfilled" ? [toLiveBlock(r.value)] : []));
          blocks.sort((a, b) => (a.blueScore === b.blueScore ? a.timeMs - b.timeMs : a.blueScore < b.blueScore ? -1 : 1));
          const seenAt = Date.now();
          blocks.forEach((b) => (b.seenMs = seenAt));
          if (!stopped && blocks.length) onBlocks(blocks);
          failures = 0;
          if (!stopped) onStatus("live");
        } catch {
          failures++;
          if (!stopped && failures >= 3) onStatus("degraded");
        }
      }
      if (!stopped) timer = window.setTimeout(tick, this.intervalMs);
    };

    tick();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }
}

// ---- SSE feed ----

interface WireTx {
  id: string;
  amount: string; // sompi
  to: string;
  outputs: number;
  coinbase: boolean;
}

interface WireBlock {
  hash: string;
  timestamp: number; // unix ms
  blueScore: string;
  daaScore: string;
  txCount: number;
  txs: WireTx[];
}

/** Snapshot entry: a non-coinbase transaction with its block. */
interface WireTransfer extends WireTx {
  blockHash: string;
  timestamp: number; // unix ms
}

function txFromWire(t: WireTx, blockHash: string, timeMs: number): LiveTx {
  return {
    id: t.id,
    blockHash,
    timeMs,
    amountSompi: toBigInt(t.amount),
    to: t.to,
    outputs: t.outputs,
    coinbase: t.coinbase,
  };
}

function fromWire(b: WireBlock): LiveBlock {
  return {
    hash: b.hash,
    timeMs: b.timestamp,
    blueScore: toBigInt(b.blueScore),
    daaScore: toBigInt(b.daaScore),
    txCount: b.txCount,
    txs: b.txs.map((t) => txFromWire(t, b.hash, b.timestamp)),
  };
}

function parseBatch(data: string): { blocks: LiveBlock[]; transfers: LiveTx[] } {
  try {
    const parsed = JSON.parse(data) as { blocks?: WireBlock[]; transfers?: WireTransfer[] };
    return {
      blocks: (parsed.blocks ?? []).map(fromWire),
      // Only in snapshots, and only from karlsen-explorer-api 0.1.4 on.
      transfers: (parsed.transfers ?? []).map((t) => txFromWire(t, t.blockHash, t.timestamp)),
    };
  } catch {
    return { blocks: [], transfers: [] };
  }
}

/** Wait before opening a new stream after the browser gave up; doubles up to the maximum. */
const RECONNECT_MIN_MS = 2_000;
const RECONNECT_MAX_MS = 30_000;

/**
 * Server-Sent Events from /live/stream. Every (re)connect starts with a `snapshot`;
 * duplicates are dropped in useLiveBlocks.
 *
 * EventSource reconnects by itself only after a dropped connection. Any HTTP error
 * while it does so (a 502 from nginx during an API restart, the API's 503 when full)
 * closes it for good, so a closed source is replaced here with a growing delay.
 */
export class SseFeed implements LiveFeed {
  constructor(private readonly url = `${API_BASE}/live/stream`) {}

  subscribe(
    onBlocks: (blocks: LiveBlock[]) => void,
    onStatus: (s: FeedStatus) => void,
    onTransfers?: (txs: LiveTx[]) => void,
  ): () => void {
    let es: EventSource | undefined;
    let timer: number | undefined;
    let delay = RECONNECT_MIN_MS;

    const handle = (e: MessageEvent<string>) => {
      onStatus("live");
      delay = RECONNECT_MIN_MS;
      const { blocks, transfers } = parseBatch(e.data);
      // Snapshot blocks arrived before this page opened; only live batches get a seen time.
      if (e.type === "blocks") {
        const seenAt = Date.now();
        blocks.forEach((b) => (b.seenMs = seenAt));
      }
      if (transfers.length) onTransfers?.(transfers);
      if (blocks.length) onBlocks(blocks);
    };

    const open = () => {
      const source = new EventSource(this.url);
      es = source;
      source.addEventListener("snapshot", handle as EventListener);
      source.addEventListener("blocks", handle as EventListener);
      source.onopen = () => onStatus("live");
      source.onerror = () => {
        if (source.readyState !== EventSource.CLOSED) {
          onStatus("connecting"); // the browser is already retrying
          return;
        }
        source.close();
        onStatus("degraded");
        // Up to 25 % jitter: after an API restart every open page reconnects at once.
        window.clearTimeout(timer);
        timer = window.setTimeout(open, delay * (1 + Math.random() / 4));
        delay = Math.min(delay * 2, RECONNECT_MAX_MS);
      };
    };

    onStatus("connecting");
    open();
    return () => {
      window.clearTimeout(timer);
      es?.close();
    };
  }
}

export const defaultFeed: LiveFeed =
  import.meta.env.VITE_LIVE_MODE === "poll" || typeof EventSource === "undefined" ? new PollingFeed() : new SseFeed();
