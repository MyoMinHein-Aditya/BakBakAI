import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { parseJsonBody } from "@/lib/validation";
import {
  createOrganizationForOwner,
  listOrganizations,
  requirePlatformSuperAdmin,
} from "@/modules/organizations";

const createOrgSchema = z.object({
  name: z.string().trim().min(2).max(120),
  ownerEmail: z.string().trim().email(),
  status: z.enum(["ACTIVE", "INACTIVE", "SUSPENDED"]).optional(),
});

export const GET = withApiHandler(async (request) => {
  await requirePlatformSuperAdmin(request);
  const url = new URL(request.url);
  const q = url.searchParams.get("q") ?? undefined;
  const status = url.searchParams.get("status") ?? undefined;
  const billingStatus = url.searchParams.get("billingStatus") ?? undefined;
  const serviceEnabled = url.searchParams.get("serviceEnabled") ?? undefined;
  const sortBy = url.searchParams.get("sortBy") ?? undefined;
  const sortDir = url.searchParams.get("sortDir") === "asc" ? "asc" : "desc";
  const page = Number.parseInt(url.searchParams.get("page") ?? "1", 10);
  const pageSize = Number.parseInt(url.searchParams.get("pageSize") ?? "12", 10);
  return ok(
    await listOrganizations({
      q,
      status,
      billingStatus,
      serviceEnabled,
      sortBy,
      sortDir,
      page: Number.isFinite(page) ? page : 1,
      pageSize: Number.isFinite(pageSize) ? pageSize : 12,
    })
  );
});

export const POST = withApiHandler(async (request) => {
  const admin = await requirePlatformSuperAdmin(request);
  const body = await parseJsonBody(request, createOrgSchema);
  return ok(await createOrganizationForOwner(body, admin), 201);
});
