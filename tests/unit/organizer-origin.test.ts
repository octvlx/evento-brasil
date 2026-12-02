import { describe, expect, it } from "vitest";
import { describeOrganizerOrigin } from "@/lib/organizer-origin";

describe("origem de campanha do organizador", () => {
  it("junta os UTMs na ordem fonte / meio / campanha / conteúdo / termo", () => {
    expect(describeOrganizerOrigin({ utmTerm: "vender ingressos", utmSource: "google", utmCampaign: "organizadores-2026-12", utmMedium: "cpc" })).toBe(
      "google / cpc / organizadores-2026-12 / vender ingressos",
    );
  });

  it("sem UTM, ou com JSON estranho da auditoria, não descreve nada", () => {
    expect(describeOrganizerOrigin(undefined)).toBeNull();
    expect(describeOrganizerOrigin({})).toBeNull();
    expect(describeOrganizerOrigin("google")).toBeNull();
    expect(describeOrganizerOrigin({ utmSource: 42, outro: "x" })).toBeNull();
  });
});
