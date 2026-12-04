const roundCurrency = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

export function calculateTradeCharges(side, total) {
  const brokerage = roundCurrency(Math.min(20, total * 0.0003));
  const stt = roundCurrency(total * 0.001);
  const gst = roundCurrency(brokerage * 0.18);
  const stampDuty = side === 'BUY' ? roundCurrency(total * 0.00015) : 0;
  const totalCharges = roundCurrency(brokerage + stt + gst + stampDuty);

  return { brokerage, stt, gst, stampDuty, totalCharges };
}

export function calculateCashAfterTrade(cash, side, total, charges) {
  const change = side === 'BUY'
    ? -total - charges.totalCharges
    : total - charges.totalCharges;
  return Number((cash + change).toFixed(2));
}
