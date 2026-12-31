import { ok, withApiHandler } from "@/lib/api-response";
import { ValidationError } from "@/lib/errors";
import { requireAuth } from "@/modules/auth";
import { calculateGuestPackageQuote, listStandardPackageQuotes } from "@/modules/wallet/pricing";

export const GET = withApiHandler(async (request) => {
  await requireAuth(request);
  const guestsParam = new URL(request.url).searchParams.get("guests");
  if (!guestsParam) {
    return ok({ packages: listStandardPackageQuotes() });
  }
  const guests = Number(guestsParam);
  if (!Number.isInteger(guests) || guests < 1 || guests > 100_000) {
    throw new ValidationError("guests must be a whole number between 1 and 100000");
  }
  return ok({ quote: calculateGuestPackageQuote(guests), packages: listStandardPackageQuotes() });
});
