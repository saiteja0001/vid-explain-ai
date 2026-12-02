import { verifyDatabaseFoundation } from "@/src/db/foundation";
import { HttpError, readJson } from "@/src/http";
import { preferencePatch } from "@/src/preferences/contracts";
import { readPreferences, savePreferences } from "@/src/preferences/repository";
import { cacheVerification } from "@/src/projects/migration";
import { emptyQuery, projectResponse, validate } from "@/src/projects/http";

export const runtime = "nodejs";
const check = cacheVerification(verifyDatabaseFoundation);

export function GET(request: Request) {
  return projectResponse(
    request,
    async ({ db, owner, headers, requestId }) => {
      emptyQuery(request);
      const account = request.headers.get("X-Studio-Account");
      if (account !== null && account !== owner)
        throw new HttpError(
          401,
          "SESSION_CHANGED",
          "Sign in with the account that opened Settings.",
        );
      return Response.json(
        { data: await readPreferences(db, owner), meta: { requestId } },
        { headers },
      );
    },
    check,
  );
}

export function PATCH(request: Request) {
  return projectResponse(
    request,
    async ({ db, owner, headers, requestId }) => {
      emptyQuery(request);
      const input = validate(preferencePatch, await readJson(request));
      return Response.json(
        { data: await savePreferences(db, owner, input), meta: { requestId } },
        { headers },
      );
    },
    check,
  );
}
