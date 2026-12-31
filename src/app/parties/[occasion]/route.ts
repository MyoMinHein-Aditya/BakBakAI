import { findOccasion, OCCASIONS } from "@/modules/parties/occasions";
import { renderOccasionPage } from "@/modules/parties/render";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return OCCASIONS.map((occasion) => ({ occasion: occasion.slug }));
}

export async function GET(_request: Request, context: { params: Promise<{ occasion: string }> }) {
  const occasion = findOccasion((await context.params).occasion);
  if (!occasion) return new Response("Occasion not found", { status: 404 });
  return new Response(renderOccasionPage(occasion), {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
