import { change } from "@/src/publishing/http";
export const runtime = "nodejs";
export function POST(
  request: Request,
  route: { params: Promise<{ id: string }> },
) {
  return change(request, route, "cancel");
}
