import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const notificationChannelId = process.env.MEMPHIS_NOTIFICATION_CHANNEL_ID?.trim() || null;

if (notificationChannelId && !/^\d{17,20}$/.test(notificationChannelId)) {
  throw new Error("MEMPHIS_NOTIFICATION_CHANNEL_ID must be a Discord snowflake.");
}

try {
  if (notificationChannelId) {
    await prisma.familyNotificationSettings.updateMany({ where: { family: "MEMPHIS", channelId: null }, data: { channelId: notificationChannelId } });
  }
  await prisma.familyNotificationSettings.upsert({ where: { family: "MEMPHIS" }, create: { family: "MEMPHIS", channelId: notificationChannelId }, update: {} });
  await prisma.rouletteSettings.upsert({
    where: { id: "global" },
    create: { id: "global", isEnabled: true, paidSpinPrice: 25, freeSpinCooldownHours: 24 },
    update: {},
  });

  await prisma.roulettePrize.upsert({
    where: { id: "default-nothing" },
    create: {
      id: "default-nothing",
      name: "Попробуйте ещё раз",
      description: "Без выигрыша в этом вращении.",
      type: "NOTHING",
      weight: 1,
      isActive: true,
      sortOrder: 0,
    },
    update: {},
  });
} finally {
  await prisma.$disconnect();
}
