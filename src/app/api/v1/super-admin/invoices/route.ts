import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { parseJsonBody } from "@/lib/validation";
import { requirePlatformSuperAdmin } from "@/modules/organizations";
import {
  generateOrganizationInvoice,
  listInvoices,
  verifyInvoicePayment,
} from "@/modules/organizations/cost-accounting.service";

const createInvoiceSchema = z.object({
  organizationId: z.string().trim().min(1),
  usagePaise: z.number().int().min(0),
  gstPercent: z.number().min(0).max(50).optional(),
});

const verifyPaymentSchema = z.object({
  invoiceId: z.string().trim().min(1),
  verifiedPaymentRef: z.string().trim().min(2).max(120),
  amountPaidPaise: z.number().int().min(0).optional(),
});

export const GET = withApiHandler(async (request) => {
  await requirePlatformSuperAdmin(request);
  const url = new URL(request.url);
  const organizationId = url.searchParams.get("organizationId") ?? undefined;
  const mode = url.searchParams.get("mode");
  const isDemo = mode === "demo" ? true : mode === "production" ? false : undefined;
  return ok({ invoices: await listInvoices({ organizationId, isDemo }) });
});

export const POST = withApiHandler(async (request) => {
  const admin = await requirePlatformSuperAdmin(request);
  const body = await parseJsonBody(request, createInvoiceSchema);
  return ok(await generateOrganizationInvoice(body, admin), 201);
});

export const PATCH = withApiHandler(async (request) => {
  const admin = await requirePlatformSuperAdmin(request);
  const body = await parseJsonBody(request, verifyPaymentSchema);
  return ok(await verifyInvoicePayment(body, admin));
});
