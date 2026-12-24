// Acceptance state of a transaction, shared by the address, wallet and tx pages.

import type { TxJson } from "../api/types";

const COINBASE_SUBNETWORK = "0100000000000000000000000000000000000000";

export function isCoinbase(t: Pick<TxJson, "subnetwork_id" | "inputs">): boolean {
  return t.subnetwork_id === COINBASE_SUBNETWORK || !t.inputs?.length;
}

/**
 * A chain block accepts a transaction within seconds. One still unaccepted after this
 * time will not be: a coinbase of a block outside the selected chain, or the losing
 * side of a double spend.
 */
const FINAL_AFTER_MS = 10 * 60_000;

export type TxStatus = "accepted" | "pending" | "unpaid" | "rejected";

export function txStatus(
  t: { isAccepted: boolean; isCoinbase: boolean; timeMs: number | null | undefined },
  nowMs: number = Date.now(),
): TxStatus {
  if (t.isAccepted) return "accepted";
  if (!t.timeMs || nowMs - t.timeMs < FINAL_AFTER_MS) return "pending";
  return t.isCoinbase ? "unpaid" : "rejected";
}

/** True when the transaction moved no coins and never will. */
export const isVoid = (s: TxStatus) => s === "unpaid" || s === "rejected";

export const TX_STATUS: Record<TxStatus, { label: string; cls: string; title: string }> = {
  accepted: { label: "accepted", cls: "ok", title: "Accepted by a block of the selected chain" },
  pending: { label: "pending", cls: "amber", title: "Waiting for a block of the selected chain to accept it" },
  unpaid: {
    label: "not paid",
    cls: "muted",
    title:
      "Coinbase of a block outside the selected chain: it never pays out. The miner of a blue block is paid by the coinbase of the chain block that merged it.",
  },
  rejected: { label: "not accepted", cls: "neg", title: "No block of the selected chain accepted it; it moved no coins" },
};
