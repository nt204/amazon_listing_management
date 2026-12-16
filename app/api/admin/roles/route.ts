import { z } from "zod";
import { ApiError, authorize, dataScope, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import {
  ALL_SYSTEM_FEATURES,
  deleteAppRole,
  listAppRoles,
  upsertAppRole,
} from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALL_PERMISSIONS = [
  "read",
  "write",
  "approve",
  "export",
  "manage_brands",
  "manage_templates",
  "manage_users",
  "manage_storage",
] as const;

const upsertSchema = z.object({
  id: z.string().trim().toLowerCase().regex(/^[a-z0-9_-]{2,40}$/, "Mã vai trò chỉ gồm chữ thường, số, _ hoặc - (2-40 ký tự)."),
  label: z.string().trim().min(1, "Tên vai trò không được để trống.").max(64),
  description: z.string().trim().max(240).optional(),
  allowedFeatures: z.array(z.enum(ALL_SYSTEM_FEATURES)).max(ALL_SYSTEM_FEATURES.length),
  permissions: z.array(z.enum(ALL_PERMISSIONS)).max(ALL_PERMISSIONS.length),
}).strict();

const deleteSchema = z.object({
  id: z.string().trim().min(1).max(64),
}).strict();

export async function GET(request: Request) {
  try {
    const actor = await authorize(request, "read");
    if (actor.role !== "admin") throw new ApiError("Bạn không có quyền xem cấu hình vai trò.", 403);
    return Response.json(
      { roles: await listAppRoles() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return routeErrorResponse(error, "Không thể tải danh sách vai trò.");
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await authorize(request, "manage_users");
    if (actor.role !== "admin") throw new ApiError("Bạn không có quyền cập nhật vai trò.", 403);
    const input = upsertSchema.parse(await readJsonBody(request, 4_000));
    const role = await upsertAppRole(dataScope(actor), input);
    return Response.json({ success: true, role });
  } catch (error) {
    return routeErrorResponse(error, "Không thể lưu cấu hình vai trò.");
  }
}

export async function DELETE(request: Request) {
  try {
    const actor = await authorize(request, "manage_users");
    if (actor.role !== "admin") throw new ApiError("Bạn không có quyền xóa vai trò.", 403);
    const input = deleteSchema.parse(await readJsonBody(request, 2_000));
    const result = await deleteAppRole(dataScope(actor), input.id);
    if (result === "system") throw new ApiError("Không thể xóa vai trò mặc định của hệ thống.", 400);
    if (result === "in_use") throw new ApiError("Đang có nhân sự sử dụng vai trò này, hãy chuyển họ sang vai trò khác trước.", 409);
    if (result === "not_found") throw new ApiError("Không tìm thấy vai trò.", 404);
    return Response.json({ success: true });
  } catch (error) {
    return routeErrorResponse(error, "Không thể xóa vai trò.");
  }
}
