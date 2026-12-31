import { buildCatalog } from "@/modules/parties/render";

export const dynamic = "force-static";

export function GET() {
  return Response.json(buildCatalog());
}
