// Fee helpers shared by the parent Settings page and the parent Analytics cards.
// All amounts are returned in the display currency (INR for Indian users, USD otherwise).
export function getFeeInfo(item: { subscription: any; course?: any }, isIndian: boolean, exchangeRate: number) {
  const s = item.subscription ?? {};
  const c = item.course ?? {};
  const conv = (v: number) => (isIndian ? Math.round(v * exchangeRate) : v);
  const priceInr = c.priceInr ? Number(c.priceInr) : null;
  const price = isIndian
    ? (priceInr ?? (c.region === "india" ? Number(c.price ?? 0) : Math.round(Number(c.price ?? 0) * exchangeRate)))
    : Number(c.price ?? 0);
  const fee = Math.max(0, price - conv(Number(s.promoDiscountAmount ?? 0)) - conv(Number(s.discountAmount ?? 0)));
  const paid: number | null = s.adminPaidAmount == null ? null : conv(Number(s.adminPaidAmount));
  const reduction = paid === null ? 0 : Math.max(0, fee - paid);
  const reductionPct = paid !== null && fee > 0 ? (reduction / fee) * 100 : 0;
  return { fee, paid, reduction, reductionPct };
}

export function formatMoney(amt: number, isIndian: boolean) {
  return isIndian
    ? new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(amt)
    : `$${amt % 1 === 0 ? amt.toFixed(0) : amt.toFixed(2)}`;
}

// admin-entered fees are shown in the currency the admin chose, with no conversion
export function formatFee(amt: number, currency?: string | null) {
  const inr = currency === "INR";
  return new Intl.NumberFormat(inr ? "en-IN" : "en-US", {
    style: "currency", currency: inr ? "INR" : "USD",
    minimumFractionDigits: amt % 1 === 0 ? 0 : 2, maximumFractionDigits: 2,
  }).format(amt);
}
