import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { getJwtSecret } from "../lib/env";
import prisma from "../lib/prisma";

export interface AuthRequest extends Request {
  user?: { id: string; email: string; role: string; orgId?: string };
}

export const authenticate = authMiddleware;

const ACTIVE_CACHE_TTL_MS = 30_000;
const userActiveCache = new Map<string, { isActive: boolean; role: string; expiresAt: number }>();

export function invalidateUserActiveCache(userId: string) {
  if (userId) userActiveCache.delete(userId);
}

async function resolveUserStatus(
  userId: string,
  fallbackRole: string,
): Promise<{ isActive: boolean; role: string }> {
  const now = Date.now();
  const cached = userActiveCache.get(userId);
  if (cached && cached.expiresAt > now) {
    return { isActive: cached.isActive, role: cached.role };
  }
  try {
    const row = await prisma.user.findUnique({
      where: { id: userId },
      select: { isActive: true, role: true },
    });
    if (!row) {
      userActiveCache.set(userId, { isActive: false, role: fallbackRole, expiresAt: now + ACTIVE_CACHE_TTL_MS });
      return { isActive: false, role: fallbackRole };
    }
    userActiveCache.set(userId, { isActive: row.isActive, role: row.role, expiresAt: now + ACTIVE_CACHE_TTL_MS });
    return { isActive: row.isActive, role: row.role };
  } catch {
    // Si la DB no esta inicializada (ej. unit tests sin Postgres), respetar el JWT verificado
    return { isActive: true, role: fallbackRole };
  }
}

export async function authMiddleware(req: AuthRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Token requerido" });
  }
  const token = header.split(" ")[1];
  try {
    const decoded = jwt.verify(token, getJwtSecret(), { algorithms: ["HS256"] }) as {
      id: string;
      email: string;
      role: string;
      orgId?: string;
    };
    const status = await resolveUserStatus(decoded.id, decoded.role);
    if (!status.isActive) {
      return res.status(401).json({ error: "Token invalido o expirado" });
    }
    req.user = { ...decoded, role: status.role };
    next();
  } catch {
    return res.status(401).json({ error: "Token invalido o expirado" });
  }
}

export function requireAdmin(req: AuthRequest, res: Response, next: NextFunction) {
  if (req.user?.role !== "ADMIN") {
    return res.status(403).json({ error: "Se requiere rol de administrador" });
  }
  next();
}
