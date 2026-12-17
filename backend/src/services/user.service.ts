import bcrypt from "bcrypt";
import { z } from "zod";
import prisma from "../lib/prisma";
import { invalidateUserActiveCache } from "../middleware/auth";
import { getAgentTelegramMap, unlinkAgentTelegram } from "./telegram.service";

export const createUserSchema = z.object({
  name: z.string().trim().min(2, "El nombre debe tener al menos 2 caracteres").max(80),
  email: z.string().trim().toLowerCase().email("Ingresá un correo válido"),
  password: z.string().min(6, "La contraseña debe tener al menos 6 caracteres").max(128),
  role: z.enum(["ADMIN", "AGENT"]).default("AGENT"),
});

export const updateUserSchema = z.object({
  name: z.string().trim().min(2, "El nombre debe tener al menos 2 caracteres").max(80).optional(),
  role: z.enum(["ADMIN", "AGENT"]).optional(),
  isActive: z.boolean().optional(),
  password: z.string().min(6, "La contraseña debe tener al menos 6 caracteres").max(128).optional(),
});

export interface PublicOrgUser {
  id: string;
  name: string | null;
  email: string;
  role: "ADMIN" | "AGENT" | string;
  isActive: boolean;
  createdAt: Date | string;
  assignedConversationsCount: number;
  telegramLinked: boolean;
  telegramChatTitle: string | null;
}

export function sanitizeUser(
  u: {
    id: string;
    name?: string | null;
    email: string;
    role: string;
    isActive: boolean;
    createdAt: Date | string;
    _count?: { assignedConversations?: number };
  },
  telegramInfo?: { active?: boolean; title?: string | null } | null,
): PublicOrgUser {
  return {
    id: u.id,
    name: u.name ?? null,
    email: u.email,
    role: u.role,
    isActive: Boolean(u.isActive),
    createdAt: u.createdAt,
    assignedConversationsCount: u._count?.assignedConversations ?? 0,
    telegramLinked: Boolean(telegramInfo?.active),
    telegramChatTitle: telegramInfo?.active ? (telegramInfo.title ?? null) : null,
  };
}

export function assertCanModifyUser(
  actorUserId: string,
  targetUserId: string,
  action: { isActive?: boolean; role?: string; deleting?: boolean },
) {
  if (actorUserId !== targetUserId) return;
  if (action.deleting) {
    throw new Error("No podés eliminar tu propia cuenta.");
  }
  if (action.isActive === false || action.role === "AGENT") {
    throw new Error("No podés desactivar ni quitar permisos de administrador a tu propia cuenta.");
  }
}

export async function listOrgUsers(orgId: string): Promise<PublicOrgUser[]> {
  const [users, tgMap] = await Promise.all([
    prisma.user.findMany({
      where: { memberships: { some: { orgId } } },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true,
        _count: { select: { assignedConversations: true } },
      },
      orderBy: [{ role: "asc" }, { createdAt: "asc" }],
    }),
    getAgentTelegramMap(orgId).catch(() => ({} as Record<string, any>)),
  ]);

  return users.map((u) => sanitizeUser(u, tgMap[u.id]));
}

export async function createOrgUser(
  orgId: string,
  input: unknown,
): Promise<PublicOrgUser> {
  const parsed = createUserSchema.parse(input);

  const existing = await prisma.user.findUnique({ where: { email: parsed.email } });
  if (existing) {
    throw new Error("Ya existe un usuario registrado con ese correo.");
  }

  const hashedPassword = await bcrypt.hash(parsed.password, 12);

  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        name: parsed.name,
        email: parsed.email,
        password: hashedPassword,
        role: parsed.role,
        isActive: true,
        memberships: {
          create: {
            orgId,
            role: parsed.role,
            isDefault: true,
          },
        },
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true,
        _count: { select: { assignedConversations: true } },
      },
    });
    return user;
  });

  return sanitizeUser(created, null);
}

export async function updateOrgUser(
  orgId: string,
  actorUserId: string,
  targetUserId: string,
  input: unknown,
): Promise<PublicOrgUser> {
  const parsed = updateUserSchema.parse(input);
  assertCanModifyUser(actorUserId, targetUserId, {
    isActive: parsed.isActive,
    role: parsed.role,
  });

  const existing = await prisma.user.findFirst({
    where: { id: targetUserId, memberships: { some: { orgId } } },
    select: { id: true },
  });
  if (!existing) {
    throw new Error("Usuario no encontrado");
  }

  const updateData: any = {};
  if (parsed.name !== undefined) updateData.name = parsed.name;
  if (parsed.role !== undefined) updateData.role = parsed.role;
  if (parsed.isActive !== undefined) updateData.isActive = parsed.isActive;
  if (parsed.password !== undefined) {
    updateData.password = await bcrypt.hash(parsed.password, 12);
  }

  const updated = await prisma.$transaction(async (tx) => {
    const user = await tx.user.update({
      where: { id: targetUserId },
      data: updateData,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true,
        _count: { select: { assignedConversations: true } },
      },
    });
    if (parsed.role !== undefined) {
      await tx.userOrganization.updateMany({
        where: { userId: targetUserId, orgId },
        data: { role: parsed.role },
      });
    }
    return user;
  });

  invalidateUserActiveCache(targetUserId);

  if (parsed.isActive === false) {
    await unlinkAgentTelegram(orgId, targetUserId).catch(() => {});
  }

  const tgMap = await getAgentTelegramMap(orgId).catch(() => ({} as Record<string, any>));
  return sanitizeUser(updated, tgMap[targetUserId]);
}

export async function deleteOrgUser(
  orgId: string,
  actorUserId: string,
  targetUserId: string,
): Promise<void> {
  assertCanModifyUser(actorUserId, targetUserId, { deleting: true });

  const existing = await prisma.user.findFirst({
    where: { id: targetUserId, memberships: { some: { orgId } } },
    select: { id: true },
  });
  if (!existing) {
    throw new Error("Usuario no encontrado");
  }

  await unlinkAgentTelegram(orgId, targetUserId).catch(() => {});
  await prisma.user.delete({ where: { id: targetUserId } });
  invalidateUserActiveCache(targetUserId);
}
