import { describe, expect, it } from "vitest";
import { qrModeChangeError } from "@/lib/qr-mode";
import { MANUAL_CHECKIN_REASONS, MANUAL_CHECKIN_REASON_LABELS } from "@/lib/manual-checkin";

describe("modo do QR do evento", () => {
  it("sem vendas, qualquer mudança vale", () => {
    expect(qrModeChangeError("STATIC", "DYNAMIC", 0)).toBeNull();
    expect(qrModeChangeError("DYNAMIC", "STATIC", 0)).toBeNull();
  });

  it("com vendas, passa para o PDF mas não volta ao QR dinâmico", () => {
    expect(qrModeChangeError("DYNAMIC", "STATIC", 3)).toBeNull();
    expect(qrModeChangeError("STATIC", "DYNAMIC", 3)).toMatch(/PDFs impressos deixam de valer/);
    expect(qrModeChangeError("STATIC", "STATIC", 3)).toBeNull();
  });

  it("todo motivo da entrada sem QR tem rótulo", () => {
    for (const r of MANUAL_CHECKIN_REASONS) expect(MANUAL_CHECKIN_REASON_LABELS[r]).toBeTruthy();
  });
});
