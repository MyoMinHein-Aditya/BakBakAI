import { prisma } from "@/lib/prisma";
import { LEGACY_INCOMPATIBLE_SPEAKERS } from "@/modules/voice/tts-compatibility";

const LEGACY_SET = new Set<string>(LEGACY_INCOMPATIBLE_SPEAKERS.map((s) => s.toLowerCase()));

async function main() {
  const legacyProfiles = await prisma.voiceProfile.findMany({
    where: {
      provider: "sarvam",
      speakerId: { in: [...LEGACY_SET] },
    },
    select: { id: true, userId: true, name: true, speakerId: true, languageCode: true, isActive: true },
  });

  console.log(`Found ${legacyProfiles.length} legacy bulbul:v3 VoiceProfile record(s).`);

  const replacementByUser = new Map<string, string>();

  async function ensureVerifiedProfileForUser(userId: string | null): Promise<string> {
    const key = userId ?? "__GLOBAL__";
    const cached = replacementByUser.get(key);
    if (cached) return cached;

    const existing = await prisma.voiceProfile.findFirst({
      where: {
        userId,
        provider: "sarvam",
        speakerId: "shubh_enhi_ads",
        isActive: true,
      },
      select: { id: true },
    });
    if (existing) {
      replacementByUser.set(key, existing.id);
      return existing.id;
    }

    const created = await prisma.voiceProfile.create({
      data: {
        userId,
        name: "Shubh (bulbul:v4-flash)",
        provider: "sarvam",
        speakerId: "shubh_enhi_ads",
        languageCode: "hi-IN",
        isPreset: userId === null,
        isActive: true,
        gender: "male",
      },
      select: { id: true },
    });
    replacementByUser.set(key, created.id);
    return created.id;
  }

  let migratedEvents = 0;
  let migratedCampaigns = 0;
  let deactivatedProfiles = 0;

  for (const profile of legacyProfiles) {
    const replacementId = await ensureVerifiedProfileForUser(profile.userId);

    const eventsToUpdate = await prisma.event.findMany({
      where: { defaultVoiceProfileId: profile.id, deletedAt: null },
      select: { id: true, title: true, userId: true },
    });

    for (const ev of eventsToUpdate) {
      await prisma.event.update({
        where: { id: ev.id },
        data: { defaultVoiceProfileId: replacementId },
      });
      await prisma.auditLog.create({
        data: {
          userId: ev.userId,
          action: "VOICE_PROFILE_LEGACY_MIGRATED",
          entityType: "Event",
          entityId: ev.id,
          metadata: {
            originalVoiceProfileId: profile.id,
            originalSpeakerId: profile.speakerId,
            replacementVoiceProfileId: replacementId,
            replacementSpeakerId: "shubh_enhi_ads",
            reason: "Legacy bulbul:v3 short speaker incompatible with bulbul:v4-flash",
          },
        },
      });
      migratedEvents += 1;
    }

    const campaignsToUpdate = await prisma.campaign.findMany({
      where: {
        voiceProfileId: profile.id,
        status: { in: ["DRAFT", "SCHEDULED", "ACTIVE", "PAUSED"] },
      },
      select: { id: true, userId: true },
    });

    for (const camp of campaignsToUpdate) {
      await prisma.campaign.update({
        where: { id: camp.id },
        data: { voiceProfileId: replacementId },
      });
      await prisma.auditLog.create({
        data: {
          userId: camp.userId,
          action: "VOICE_PROFILE_LEGACY_MIGRATED",
          entityType: "Campaign",
          entityId: camp.id,
          metadata: {
            originalVoiceProfileId: profile.id,
            originalSpeakerId: profile.speakerId,
            replacementVoiceProfileId: replacementId,
            replacementSpeakerId: "shubh_enhi_ads",
            reason: "Legacy bulbul:v3 short speaker incompatible with bulbul:v4-flash",
          },
        },
      });
      migratedCampaigns += 1;
    }

    if (profile.isActive) {
      await prisma.voiceProfile.update({
        where: { id: profile.id },
        data: { isActive: false },
      });
      await prisma.auditLog.create({
        data: {
          userId: profile.userId,
          action: "VOICE_PROFILE_LEGACY_DEACTIVATED",
          entityType: "VoiceProfile",
          entityId: profile.id,
          metadata: {
            originalSpeakerId: profile.speakerId,
            replacementVoiceProfileId: replacementId,
            replacementSpeakerId: "shubh_enhi_ads",
            reason: "Legacy bulbul:v3 short speaker deactivated; original record preserved",
          },
        },
      });
      deactivatedProfiles += 1;
    }
  }

  console.log(
    JSON.stringify({
      legacyProfilesFound: legacyProfiles.length,
      deactivatedProfiles,
      migratedEvents,
      migratedCampaigns,
    })
  );
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
