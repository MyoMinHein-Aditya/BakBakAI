import { describe, expect, it, vi } from "vitest";
import {
  buildBolnaBatchCsv,
  createBolnaBatch,
  scheduleBolnaBatch,
} from "@/modules/voice-providers/bolna-batch";
import type { ResolvedBolnaConfig } from "@/modules/voice-providers/provider-config";

const baseConfig: ResolvedBolnaConfig = {
  provider: "bolna",
  apiKey: "test-key",
  baseUrl: "https://api.bolna.ai",
  fromNumber: "+918012345678",
  telephonyEnabled: true,
  voiceMappings: {},
};

describe("Bolna built-in Batch Campaign API", () => {
  it("builds valid CSV with required contact_number header and escaping", () => {
    const csv = buildBolnaBatchCsv([
      { phoneE164: "+919876543210", name: "Rahul Sharma" },
      { phoneE164: "+919812345678", name: 'Priya, "Jr"' },
    ]);

    const lines = csv.split("\n");
    expect(lines[0]).toBe("contact_number,customer_name,guest_name");
    expect(lines[1]).toBe("+919876543210,Rahul Sharma,Rahul Sharma");
    expect(lines[2]).toBe('+919812345678,"Priya, ""Jr""","Priya, ""Jr"""');
  });

  it("creates and schedules a Bolna batch campaign via official endpoints", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ batch_id: "batch-123", state: "created" }), { status: 201 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ state: "scheduled" }), { status: 200 })
      );

    const created = await createBolnaBatch(
      baseConfig,
      {
        agentId: "1c91fb44-31ae-40bd-8747-fe2aea4ab820",
        contacts: [
          { phoneE164: "+919876543210", name: "Rahul" },
          { phoneE164: "+919812345678", name: "Priya" },
        ],
      },
      fetchMock as unknown as typeof fetch
    );

    expect(created).toEqual({ batchId: "batch-123", state: "created" });
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "https://api.bolna.ai/batches",
      expect.objectContaining({ method: "POST" })
    );

    const form = fetchMock.mock.calls[0]![1]!.body as FormData;
    expect(form.get("agent_id")).toBe("1c91fb44-31ae-40bd-8747-fe2aea4ab820");
    expect(form.get("from_phone_numbers[0]")).toBe("+918012345678");

    const scheduled = await scheduleBolnaBatch(
      baseConfig,
      created.batchId,
      undefined,
      fetchMock as unknown as typeof fetch
    );
    expect(scheduled.state).toBe("scheduled");
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://api.bolna.ai/batches/batch-123/schedule",
      expect.objectContaining({ method: "POST" })
    );
  });

  it("fails closed when telephony is disabled or agentId is missing", async () => {
    await expect(
      createBolnaBatch(
        { ...baseConfig, telephonyEnabled: false },
        { agentId: "ag1", contacts: [{ phoneE164: "+919876543210" }] }
      )
    ).rejects.toThrow(/telephony is disabled/i);

    await expect(
      createBolnaBatch(baseConfig, {
        agentId: "   ",
        contacts: [{ phoneE164: "+919876543210" }],
      })
    ).rejects.toThrow(/No Bolna agent is provisioned/i);
  });
});
