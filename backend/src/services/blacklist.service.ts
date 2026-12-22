import prisma from "../lib/prisma";

export const BLACKLIST_TAG_PRISMA_OR = [
  { name: { equals: "blacklist", mode: "insensitive" as const } },
  { name: { equals: "lista negra", mode: "insensitive" as const } },
];

export function isBlacklistTagName(name?: string | null): boolean {
  const normalized = String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return normalized === "blacklist" || normalized === "lista negra";
}

export async function isBlacklisted(contactId: string): Promise<boolean> {
  const link = await prisma.contactTags.findFirst({
    where: {
      contactId,
      tag: { OR: BLACKLIST_TAG_PRISMA_OR },
    },
    select: { contactId: true },
  });
  return !!link;
}
