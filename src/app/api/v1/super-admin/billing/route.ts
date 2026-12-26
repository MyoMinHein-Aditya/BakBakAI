import { ok, withApiHandler } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { requirePlatformSuperAdmin } from "@/modules/organizations";
import { getAdminOverview } from "@/modules/wallet";

export const GET = withApiHandler(async (request) => {
  await requirePlatformSuperAdmin(request);
  const [overview, transactions] = await Promise.all([
    getAdminOverview(),
    prisma.walletTransaction.findMany({
      orderBy: { createdAt: "desc" },
      take: 30,
      select: {
        id: true,
        userId: true,
        type: true,
        amountPaise: true,
        balanceAfterPaise: true,
        note: true,
        createdAt: true,
      },
    }),
  ]);
  const userIds = [...new Set(transactions.map((t) => t.userId))];
  const txUsers =
    userIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, email: true, name: true },
        })
      : [];
  const userById = new Map(txUsers.map((u) => [u.id, u]));
  return ok({
    ...overview,
    transactions: transactions.map((t) => {
      const u = userById.get(t.userId);
      return {
        id: t.id,
        type: t.type,
        amountPaise: t.amountPaise,
        balanceAfterPaise: t.balanceAfterPaise,
        description: t.note,
        createdAt: t.createdAt,
        userEmail: u?.email ?? null,
        userName: u?.name ?? null,
      };
    }),
  });
});
