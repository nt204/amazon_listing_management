import { after, NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, authorize, dataScope, routeErrorResponse } from "@/lib/api-guard";
import {
  deleteTeamTrelloBoard,
  getTeamTrelloBoard,
  getUserTrelloSettings,
  listTeamTrelloBoards,
  listTrelloImageDerivativeReferences,
  saveTeamTrelloBoard,
  saveUserTrelloSettings,
  updateTeamTrelloBoardName,
} from "@/lib/db";
import {
  extractTrelloBoardId,
  fetchTrelloBoardName,
  fetchTrelloCards,
  fetchTrelloLists,
  moveTrelloCard,
  withStoredTrelloImagePreviews,
} from "@/lib/trello";
import { syncMissingTrelloImageDerivatives } from "@/lib/trello-image-sync";
import { getTrelloServerCredentials } from "@/lib/trello-server-config";
import { getCachedOrFetch, invalidateCachePattern } from "@/lib/redis";

export const runtime = "nodejs";

const inspectBoardSchema = z.object({
  action: z.literal("inspect-board"),
  boardId: z.string().trim().min(1, "Board ID hoặc URL Trello Board là bắt buộc"),
}).strict();

const saveListingSettingsSchema = z.object({
  action: z.literal("save-listing-settings"),
  boardId: z.string().trim().min(1),
  listingSourceListId: z.string().trim().min(1),
  listingTargetListId: z.string().trim().min(1),
}).strict();

const saveMockupSettingsSchema = z.object({
  action: z.literal("save-mockup-settings"),
  boardId: z.string().trim().min(1),
  mockupSourceListId: z.string().trim().min(1),
  mockupTargetListId: z.string().trim().min(1),
}).strict();

const moveCardSchema = z.object({
  action: z.literal("move-card"),
  cardId: z.string().trim().min(1),
  idList: z.string().trim().min(1),
  pos: z.union([z.literal("top"), z.literal("bottom"), z.number()]).optional(),
}).strict();

const selectBoardSchema = z.object({
  action: z.literal("select-board"),
  boardId: z.string().trim().min(1),
}).strict();

const deleteBoardSchema = z.object({
  action: z.literal("delete-board"),
  boardId: z.string().trim().min(1),
}).strict();

export async function GET(request: Request) {
  try {
    const actor = await authorize(request, "read");
    const scope = dataScope(actor);
    const isAdmin = actor.role === "admin";
    const { searchParams } = new URL(request.url);
    const action = searchParams.get("action");
    const [settings, savedBoards] = await Promise.all([
      getUserTrelloSettings(scope),
      listTeamTrelloBoards(scope, { isAdmin }),
    ]);
    const { boardId } = settings;
    const credentialsConfigured = Boolean(
      process.env.TRELLO_API_KEY?.trim() && process.env.TRELLO_TOKEN?.trim(),
    );

    if (!action) {
      let boardsWithNames = savedBoards;
      if (credentialsConfigured && savedBoards.some((b) => !b.boardName)) {
        const { apiKey, token } = getTrelloServerCredentials();
        boardsWithNames = await Promise.all(
          savedBoards.map(async (b) => {
            if (b.boardName) return b;
            const fetchedName = await fetchTrelloBoardName(b.boardId, apiKey, token);
            if (fetchedName) {
              await updateTeamTrelloBoardName(scope, b.boardId, fetchedName).catch(() => undefined);
              return { ...b, boardName: fetchedName };
            }
            return b;
          }),
        );
      }
      return NextResponse.json({
        configured: credentialsConfigured,
        ...settings,
        savedBoards: boardsWithNames,
      });
    }

    const { apiKey, token } = getTrelloServerCredentials();
    if (!boardId) {
      throw new ApiError("Vui lòng lưu Board ID hoặc URL Trello Board trước.", 400);
    }
    const lists = await getCachedOrFetch(
      `trello:lists:${boardId}:${scope.teamId}:${scope.actorId}`,
      30,
      () => fetchTrelloLists(boardId, apiKey, token),
    );

    if (action === "get-lists") return NextResponse.json({ lists });

    if (action === "get-cards") {
      const listId = searchParams.get("listId")?.trim() || "";
      if (!listId || !lists.some((list) => list.id === listId)) {
        throw new ApiError("List ID không thuộc Trello Board đã lưu.", 400);
      }
      const cards = await getCachedOrFetch(
        `trello:board:${boardId}:${listId}:${scope.teamId}:${scope.actorId}`,
        30,
        () => fetchTrelloCards(listId, apiKey, token),
      );
      const references = await listTrelloImageDerivativeReferences(
        scope,
        cards.map((card) => card.id),
      );
      after(async () => {
        const result = await syncMissingTrelloImageDerivatives({
          scope,
          cards,
          apiKey,
          token,
        }).catch((error) => {
          console.warn(
            "[Trello preview sync] Không thể quét ảnh cột Trello:",
            error instanceof Error ? error.message : String(error),
          );
          return null;
        });
        if (result?.requested) {
          console.info(
            `[Trello preview sync] Cột Trello: ${result.succeeded}/${result.requested} ảnh đã lưu, ${result.failed} lỗi.`,
          );
        }
      });
      return NextResponse.json({ cards: withStoredTrelloImagePreviews(cards, references) });
    }

    throw new ApiError("Thao tác Trello không hợp lệ.", 400);
  } catch (error) {
    return routeErrorResponse(error, "Không thể lấy thông tin Trello.");
  }
}

export async function POST(request: Request) {
  try {
    const actor = await authorize(request, "write");
    const scope = dataScope(actor);
    const isAdmin = actor.role === "admin";
    const body = await request.json();
    const { apiKey, token } = getTrelloServerCredentials();

    if (body?.action === "move-card") {
      const input = moveCardSchema.parse(body);
      const { boardId } = await getUserTrelloSettings(scope);
      if (!boardId) throw new ApiError("Vui lòng lưu Trello Board trước.", 400);
      const lists = await fetchTrelloLists(boardId, apiKey, token);
      if (!lists.some((list) => list.id === input.idList)) {
        throw new ApiError("Cột đích không thuộc Trello Board đã lưu.", 400);
      }
      const updatedCard = await moveTrelloCard(
        input.cardId,
        input.idList,
        apiKey,
        token,
        input.pos || "top",
      );
      await Promise.all([
        invalidateCachePattern("trello:board:*"),
        invalidateCachePattern("trello:listing:*"),
      ]);
      return NextResponse.json({ success: true, card: updatedCard });
    }

    if (body?.action === "inspect-board") {
      const input = inspectBoardSchema.parse(body);
      const boardId = extractTrelloBoardId(input.boardId);
      if (!boardId) throw new ApiError("Board ID hoặc URL Trello Board không hợp lệ.", 400);
      const [lists, boardName, existingBoard] = await Promise.all([
        fetchTrelloLists(boardId, apiKey, token),
        fetchTrelloBoardName(boardId, apiKey, token),
        getTeamTrelloBoard(scope, boardId),
      ]);
      return NextResponse.json({
        success: true,
        boardId,
        boardName,
        lists,
        existingBoard,
      });
    }

    if (body?.action === "select-board") {
      const input = selectBoardSchema.parse(body);
      const boardId = extractTrelloBoardId(input.boardId);
      if (!boardId) throw new ApiError("Board ID không hợp lệ.", 400);
      const targetBoard = await getTeamTrelloBoard(scope, boardId, { isAdmin, enforceAccess: true });
      if (!targetBoard) throw new ApiError("Không tìm thấy bảng Trello đã lưu.", 404);
      const settings = {
        boardId: targetBoard.boardId,
        listingSourceListId: targetBoard.listingSourceListId,
        listingTargetListId: targetBoard.listingTargetListId,
        mockupSourceListId: targetBoard.mockupSourceListId,
        mockupTargetListId: targetBoard.mockupTargetListId,
      };
      await saveUserTrelloSettings(scope, settings);
      const [lists, fetchedBoardName] = await Promise.all([
        fetchTrelloLists(boardId, apiKey, token),
        targetBoard.boardName ? Promise.resolve(targetBoard.boardName) : fetchTrelloBoardName(boardId, apiKey, token),
      ]);
      if (!targetBoard.boardName && fetchedBoardName) {
        await saveTeamTrelloBoard(scope, { ...settings, boardName: fetchedBoardName });
      }
      const savedBoards = await listTeamTrelloBoards(scope, { isAdmin });
      return NextResponse.json({ success: true, ...settings, lists, savedBoards });
    }

    if (body?.action === "delete-board") {
      const input = deleteBoardSchema.parse(body);
      const boardId = extractTrelloBoardId(input.boardId);
      if (!boardId) throw new ApiError("Board ID không hợp lệ.", 400);
      await deleteTeamTrelloBoard(scope, boardId, { isAdmin });
      const [settings, savedBoards] = await Promise.all([
        getUserTrelloSettings(scope),
        listTeamTrelloBoards(scope, { isAdmin }),
      ]);
      return NextResponse.json({ success: true, ...settings, savedBoards });
    }

    let boardIdInput = "";
    let sourceListId = "";
    let targetListId = "";
    let workflow: "listing" | "mockup";

    if (body?.action === "save-listing-settings") {
      const input = saveListingSettingsSchema.parse(body);
      boardIdInput = input.boardId;
      sourceListId = input.listingSourceListId;
      targetListId = input.listingTargetListId;
      workflow = "listing";
    } else if (body?.action === "save-mockup-settings") {
      const input = saveMockupSettingsSchema.parse(body);
      boardIdInput = input.boardId;
      sourceListId = input.mockupSourceListId;
      targetListId = input.mockupTargetListId;
      workflow = "mockup";
    } else {
      throw new ApiError("Thao tác Trello không hợp lệ.", 400);
    }

    const boardId = extractTrelloBoardId(boardIdInput);
    if (!boardId) throw new ApiError("Board ID hoặc URL Trello Board không hợp lệ.", 400);
    const [lists, boardName, existingShared] = await Promise.all([
      fetchTrelloLists(boardId, apiKey, token),
      fetchTrelloBoardName(boardId, apiKey, token),
      getTeamTrelloBoard(scope, boardId),
    ]);
    const boardListIds = new Set(lists.map((list) => list.id));
    const selectedListIds = [sourceListId, targetListId];
    if (selectedListIds[0] === selectedListIds[1]) {
      throw new ApiError("Cột đầu và cột đích phải khác nhau.", 400);
    }
    if (!selectedListIds.every((listId) => boardListIds.has(listId))) {
      throw new ApiError("Một hoặc nhiều cột đã chọn không thuộc Trello Board này.", 400);
    }
    const baseSettings = existingShared
      ? {
          boardId,
          listingSourceListId: existingShared.listingSourceListId,
          listingTargetListId: existingShared.listingTargetListId,
          mockupSourceListId: existingShared.mockupSourceListId,
          mockupTargetListId: existingShared.mockupTargetListId,
        }
      : {
          boardId,
          listingSourceListId: "",
          listingTargetListId: "",
          mockupSourceListId: "",
          mockupTargetListId: "",
        };
    const settings = {
      ...baseSettings,
      ...(workflow === "listing"
        ? {
            listingSourceListId: sourceListId,
            listingTargetListId: targetListId,
          }
        : {
            mockupSourceListId: sourceListId,
            mockupTargetListId: targetListId,
          }),
    };
    await Promise.all([
      saveTeamTrelloBoard(scope, { ...settings, boardName }),
      saveUserTrelloSettings(scope, settings),
    ]);
    const savedBoards = await listTeamTrelloBoards(scope, { isAdmin });
    await Promise.all([
      invalidateCachePattern("trello:board:*"),
      invalidateCachePattern("trello:listing:*"),
      invalidateCachePattern("trello:lists:*"),
    ]);
    return NextResponse.json({ success: true, ...settings, lists, savedBoards });
  } catch (error) {
    return routeErrorResponse(error, "Không thể kiểm tra hoặc lưu Trello Board.");
  }
}
