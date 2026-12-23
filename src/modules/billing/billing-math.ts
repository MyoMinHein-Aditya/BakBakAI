/**
 * Pure integer-paise financial arithmetic for BakBak.ai Postpaid Billing.
 * ZERO floating-point math is used for money calculations.
 *
 * Defaults:
 * - Customer launch rate: ₹5.00/min = 500 paise/min
 * - Default GST rate: 18% = 1800 basis points (bps)
 */
export const DEFAULT_RATE_PAISE_PER_MIN = 500;
export const DEFAULT_GST_BPS = 1800;

export interface CallChargeCalculation {
  billableSeconds: number;
  /** Billable minutes scaled by 100 (e.g. 2.00 min = 200). */
  billableMinutesX100: number;
  ratePaisePerMin: number;
  customerChargePaise: number;
  gstBps: number;
  gstPaise: number;
  totalPayablePaise: number;
}

/**
 * Calculates exact postpaid call charges using integer arithmetic.
 * Example: 120 seconds @ 500 paise/min (₹5/min) = 1000 paise (₹10.00) + 180 paise GST = 1180 paise (₹11.80).
 */
export function calculateCallUsagePaise(
  billableSeconds: number,
  ratePaisePerMin = DEFAULT_RATE_PAISE_PER_MIN,
  gstBps = DEFAULT_GST_BPS
): CallChargeCalculation {
  const safeSecs = Math.max(0, Math.round(billableSeconds));
  const safeRate = Math.max(0, Math.round(ratePaisePerMin));
  const safeGstBps = Math.max(0, Math.round(gstBps));

  // Round to nearest whole paise: (secs * ratePaisePerMin) / 60
  const customerChargePaise = Math.round((safeSecs * safeRate) / 60);
  const billableMinutesX100 = Math.round((safeSecs * 100) / 60);
  const gstPaise = Math.round((customerChargePaise * safeGstBps) / 10_000);
  const totalPayablePaise = customerChargePaise + gstPaise;

  return {
    billableSeconds: safeSecs,
    billableMinutesX100,
    ratePaisePerMin: safeRate,
    customerChargePaise,
    gstBps: safeGstBps,
    gstPaise,
    totalPayablePaise,
  };
}

export interface GrossMarginResult {
  revenueExclGstPaise: number;
  providerCostPaise: number;
  grossMarginPaise: number;
  /** Margin percentage scaled to 2 decimal places (e.g. 40.00). Null when revenue is 0. */
  grossMarginPercent: number | null;
}

export function calculateGrossMargin(
  revenueExclGstPaise: number,
  providerCostPaise: number
): GrossMarginResult {
  const grossMarginPaise = revenueExclGstPaise - providerCostPaise;
  const grossMarginPercent =
    revenueExclGstPaise === 0
      ? null
      : Math.round((grossMarginPaise * 10_000) / revenueExclGstPaise) / 100;

  return {
    revenueExclGstPaise,
    providerCostPaise,
    grossMarginPaise,
    grossMarginPercent,
  };
}

export function formatPaiseAsInr(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const rem = String(abs % 100).padStart(2, "0");
  return `${sign}₹${rupees.toLocaleString("en-IN")}.${rem}`;
}
