/** Transfers that change currency (e.g. ₪ wallet → Rs. wallet): what was sent, received and lost to fees. */
export interface RemitTx {
  id: string;
  date: string;
  amount: number; // sent, in the source currency
  exchange_rate: number | null;
  transfer_charge: number | null;
  account_id: string;
  to_account_id: string | null;
  description: string;
}

export interface Remittance {
  id: string;
  date: string;
  from: string;
  to: string;
  sent: number;
  rate: number; // rate applied before the fee
  fee: number; // in the destination currency
  received: number; // what actually landed
  effectiveRate: number; // received ÷ sent — the rate you really got
  description: string;
}

export function remittances(
  txs: (RemitTx & { type: string })[],
  currencyOf: (accountId: string) => string | undefined,
): Remittance[] {
  const out: Remittance[] = [];
  for (const t of txs) {
    if (t.type !== "transfer" || !t.to_account_id) continue;
    const from = currencyOf(t.account_id);
    const to = currencyOf(t.to_account_id);
    if (!from || !to || from === to) continue;
    const rate = Number(t.exchange_rate) || 1;
    const fee = Number(t.transfer_charge) || 0;
    const received = Number(t.amount) * rate - fee;
    out.push({
      id: t.id,
      date: t.date,
      from,
      to,
      sent: Number(t.amount),
      rate,
      fee,
      received,
      effectiveRate: Number(t.amount) > 0 ? received / Number(t.amount) : 0,
      description: t.description,
    });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}
