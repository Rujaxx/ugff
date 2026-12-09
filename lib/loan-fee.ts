/** The file charge: 5% of the final approved amount, kept back from the payout. */
export const FILE_CHARGE_PERCENT = 5;

/** In paise, rounded half up. 10,000 rupees (1,000,000 paise) gives 500 rupees (50,000). */
export const fileChargeOf = (approvedPaise: number): number =>
  Math.floor((approvedPaise * FILE_CHARGE_PERCENT + 50) / 100);

/** What the member receives at payout: approved minus the charge kept back. */
export const netOf = (loan: { approvedPaise: number | null; fileChargePaise: number }): number =>
  (loan.approvedPaise ?? 0) - loan.fileChargePaise;

/**
 * What the member owes and repays: the whole approved amount. The charge is paid through the
 * installments, so repaying only what was received would not pay it (client rule, 2026-12-09).
 */
export const owedOf = (loan: { approvedPaise: number | null }): number => loan.approvedPaise ?? 0;
