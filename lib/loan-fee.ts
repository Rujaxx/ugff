/** The file charge: 5% of the final approved amount, taken off the payout. */
export const FILE_CHARGE_PERCENT = 5;

/** In paise, rounded half up. 10,000 rupees (1,000,000 paise) gives 500 rupees (50,000). */
export const fileChargeOf = (approvedPaise: number): number =>
  Math.floor((approvedPaise * FILE_CHARGE_PERCENT + 50) / 100);

/** What the member receives, and what they repay: approved minus the charge kept on the loan. */
export const netOf = (loan: { approvedPaise: number | null; fileChargePaise: number }): number =>
  (loan.approvedPaise ?? 0) - loan.fileChargePaise;
