import { z } from "zod";
import { authorize, dataScope, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { BANNED_PHRASE_MAX_LENGTH, cleanBannedPhrase } from "@/lib/title-banned-phrases";
import { addBannedTitlePhrase, getBannedTitlePhrases, removeBannedTitlePhrase } from "@/lib/title-banned-phrases-db";

export const runtime = "nodejs";

const bodySchema = z.object({
  phrase: z.string().transform(cleanBannedPhrase).pipe(
    z.string()
      .min(3, "Cụm từ cần ít nhất 3 ký tự.")
      .max(BANNED_PHRASE_MAX_LENGTH, `Cụm từ tối đa ${BANNED_PHRASE_MAX_LENGTH} ký tự.`)
      .regex(/[\p{L}\p{N}]/u, "Cụm từ cần có chữ hoặc số."),
  ),
}).strict();

export async function GET(request: Request) {
  try {
    await authorize(request, "read", "listing");
    return Response.json({ phrases: await getBannedTitlePhrases() });
  } catch (error) {
    return routeErrorResponse(error, "Không tải được danh sách từ cấm.", 500);
  }
}

export async function POST(request: Request) {
  try {
    const scope = dataScope(await authorize(request, "write", "listing"));
    const { phrase } = bodySchema.parse(await readJsonBody(request, 1_000));
    return Response.json({ phrases: await addBannedTitlePhrase(scope, phrase) });
  } catch (error) {
    return routeErrorResponse(error, "Không thêm được cụm từ.", 400);
  }
}

export async function DELETE(request: Request) {
  try {
    const scope = dataScope(await authorize(request, "write", "listing"));
    const { phrase } = bodySchema.parse(await readJsonBody(request, 1_000));
    return Response.json({ phrases: await removeBannedTitlePhrase(scope, phrase) });
  } catch (error) {
    return routeErrorResponse(error, "Không xoá được cụm từ.", 400);
  }
}
