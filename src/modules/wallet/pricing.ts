/**
 * Configurable guest-based prepaid wallet top-up packages.
 * Baseline assumption: 1 billed minute per guest (actual usage is deducted per started minute).
 * All customer-facing prices are in whole paise, GST (18%) included.
 */

export interface GuestPackageTier {
  id: string;
  label: string;
  minGuests: number;
  maxGuests: number | null;
  defaultGuests: number;
  pricePerGuestPaise: number;
  /** Estimated variable vendor cost per 60s minute excl. GST (paise). */
  estimatedVarCostPaisePerMin: number;
  targetMarginLabel: string;
}

export interface GuestPackageQuote {
  tierId: string;
  label: string;
  guestCount: number;
  assumedMinutesPerGuest: number;
  pricePerGuestPaise: number;
  recommendedTopupPaise: number;
  netRevenueExclGstPaise: number;
  gstAmountPaise: number;
  estimatedVariableCostPaise: number;
  estimatedGrossProfitPaise: number;
  estimatedGrossMarginPct: number;
  targetMarginLabel: string;
}

export const PRICING_ASSUMPTIONS = {
  gstRatePct: 18,
  assumedMinutesPerGuest: 1,
  sarvamSttPaisePerMinExclGst: 49, // Public list: ₹0.49/min
  sarvamTtsPaisePerMinExclGst: 100, // Public list: ₹2.00/1K chars (~500 chars/min)
  sarvamLlmPaisePerMinExclGst: 4, // Public Token Factory (~3K in / 300 out)
  exotelBasePaisePerMinExclGst: 100, // Estimated ₹1.00/min (account rate card unverified)
} as const;

export const GUEST_PACKAGE_TIERS: readonly GuestPackageTier[] = [
  {
    id: "pack-50",
    label: "50 Guests",
    minGuests: 1,
    maxGuests: 50,
    defaultGuests: 50,
    pricePerGuestPaise: 600, // ₹6.00 / guest
    estimatedVarCostPaisePerMin: 253,
    targetMarginLabel: "Base margin tier",
  },
  {
    id: "pack-100",
    label: "100 Guests",
    minGuests: 51,
    maxGuests: 100,
    defaultGuests: 100,
    pricePerGuestPaise: 580, // ₹5.80 / guest
    estimatedVarCostPaisePerMin: 238, // Reflects volume telephony efficiency assumption
    targetMarginLabel: "Improved margin tier",
  },
  {
    id: "pack-150",
    label: "150 Guests",
    minGuests: 101,
    maxGuests: 150,
    defaultGuests: 150,
    pricePerGuestPaise: 560, // ₹5.60 / guest
    estimatedVarCostPaisePerMin: 223,
    targetMarginLabel: "Moderate margin tier",
  },
  {
    id: "pack-200",
    label: "200 Guests",
    minGuests: 151,
    maxGuests: 200,
    defaultGuests: 200,
    pricePerGuestPaise: 540, // ₹5.40 / guest
    estimatedVarCostPaisePerMin: 208,
    targetMarginLabel: "Better margin tier",
  },
  {
    id: "pack-custom-mid",
    label: "Custom (201–499 Guests)",
    minGuests: 201,
    maxGuests: 499,
    defaultGuests: 400,
    pricePerGuestPaise: 520, // ₹5.20 / guest
    estimatedVarCostPaisePerMin: 193,
    targetMarginLabel: "Volume custom tier",
  },
  {
    id: "pack-custom-high",
    label: "Custom (500+ Guests)",
    minGuests: 500,
    maxGuests: null,
    defaultGuests: 800,
    pricePerGuestPaise: 500, // ₹5.00 / guest
    estimatedVarCostPaisePerMin: 178,
    targetMarginLabel: "High-volume tier",
  },
];

export function resolveGuestTier(guestCount: number): GuestPackageTier {
  const count = Math.max(1, Math.trunc(guestCount));
  return (
    GUEST_PACKAGE_TIERS.find(
      (tier) => count >= tier.minGuests && (tier.maxGuests === null || count <= tier.maxGuests)
    ) ?? GUEST_PACKAGE_TIERS[GUEST_PACKAGE_TIERS.length - 1]!
  );
}

export function calculateGuestPackageQuote(guestCount: number): GuestPackageQuote {
  const count = Math.max(1, Math.trunc(guestCount));
  const tier = resolveGuestTier(count);
  const recommendedTopupPaise = count * tier.pricePerGuestPaise;
  const netRevenueExclGstPaise = Math.round(recommendedTopupPaise / 1.18);
  const gstAmountPaise = recommendedTopupPaise - netRevenueExclGstPaise;
  const estimatedVariableCostPaise = count * tier.estimatedVarCostPaisePerMin;
  const estimatedGrossProfitPaise = netRevenueExclGstPaise - estimatedVariableCostPaise;
  const estimatedGrossMarginPct =
    netRevenueExclGstPaise > 0
      ? Math.round((estimatedGrossProfitPaise / netRevenueExclGstPaise) * 1000) / 10
      : 0;

  return {
    tierId: tier.id,
    label: tier.label,
    guestCount: count,
    assumedMinutesPerGuest: PRICING_ASSUMPTIONS.assumedMinutesPerGuest,
    pricePerGuestPaise: tier.pricePerGuestPaise,
    recommendedTopupPaise,
    netRevenueExclGstPaise,
    gstAmountPaise,
    estimatedVariableCostPaise,
    estimatedGrossProfitPaise,
    estimatedGrossMarginPct,
    targetMarginLabel: tier.targetMarginLabel,
  };
}

export function listStandardPackageQuotes(): GuestPackageQuote[] {
  return [50, 100, 150, 200, 400, 800].map((count) => calculateGuestPackageQuote(count));
}
