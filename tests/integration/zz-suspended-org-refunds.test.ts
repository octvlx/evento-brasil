// Organização suspensa (ex.: suspeita de fraude): não cobra mais, mas o que já foi vendido
// ainda precisa ser consultado e devolvido pela conta Mercado Pago dela.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MercadoPagoAdapter } from "@/server/payments/mercadopago";
import { beginConnection, finishConnection, getMercadoPagoAccessToken, getMercadoPagoAccessTokenForUser } from "@/server/payments/mercadopago-oauth";
import { cancelEvent } from "@/server/services/cancellation";
import { setOrganizationSuspended } from "@/server/services/organizers";
import { applyPaymentSnapshot } from "@/server/services/payments";
import { adminRefundOrder } from "@/server/services/refunds";
import { adapter, buyAndPay, db, makeEvent, makeOrg, makeUser, resetDb } from "../support/fixtures";

vi.hoisted(() => {
  process.env.MERCADO_PAGO_CLIENT_ID = "integration-client";
  process.env.MERCADO_PAGO_CLIENT_SECRET = "test-only-client-secret";
  process.env.MERCADO_PAGO_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
});

beforeEach(resetDb);
afterEach(() => vi.unstubAllGlobals());

const tokens = { access_token: "integration-access", refresh_token: "integration-refresh", user_id: 789, token_type: "bearer", expires_in: 36000, scope: "offline_access payments write" };

async function sale() {
  const owner = await makeUser();
  const org = await makeOrg(owner);
  const event = await makeEvent(org, { tickets: [{ priceCents: 10000, quantityTotal: 10 }] });
  const admin = await makeUser({ admin: true });
  const { order } = await buyAndPay(await makeUser(), event.id, [{ ticketTypeId: event.ticketTypes[0].id, quantity: 1 }]);
  return { owner, org, event, admin, order };
}

describe("organização suspensa com Mercado Pago", () => {
  it("cancelar o evento devolve o dinheiro; cobrança nova continua recusada", async () => {
    const { owner, org, event, admin, order } = await sale();
    const flow = await beginConnection(db, owner, org.id);
    const refunds: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.includes("/oauth/token")) return Response.json(tokens);
      if (url.endsWith("/refunds")) {
        refunds.push(url);
        return Response.json({ id: 1, status: "approved" });
      }
      return Response.json({}, { status: 500 });
    }));
    await finishConnection(db, owner, flow.cookie, new URL(flow.url).searchParams.get("state")!, "code");
    await setOrganizationSuspended(db, admin, org.id, true, "Suspeita de fraude");

    await cancelEvent(db, new MercadoPagoAdapter(db, "test-only"), admin, event.id, "Evento não vai acontecer", { asAdmin: true });

    expect(refunds).toHaveLength(1);
    expect((await db.refund.findFirstOrThrow({ where: { orderId: order.id } })).status).toBe("SUCCEEDED");
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("REFUNDED");
    // Avisos do provedor (pela conta recebedora) seguem sendo consultados.
    expect(await getMercadoPagoAccessTokenForUser(db, "789")).toBe(tokens.access_token);
    await expect(getMercadoPagoAccessToken(db, org.id, { newCharge: true })).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
  });
});

describe("segundo pagamento do mesmo pedido", () => {
  it("aprovado depois do reembolso do primeiro: marcado para devolução manual", async () => {
    const { admin, order } = await sale();
    expect((await adminRefundOrder(db, adapter, admin, order.id, "Pedido do comprador")).status).toBe("SUCCEEDED");
    const second = await db.payment.create({ data: { orderId: order.id, provider: "simulated", method: "PIX", status: "EXPIRED", amountCents: order.totalCents, idempotencyKey: "segundo" } });

    const outcome = await applyPaymentSnapshot(db, adapter, { providerPaymentId: "segundo-pagamento", externalReference: second.id, status: "PAID", rawStatus: "approved", amountCents: order.totalCents, processingFeeCents: 0 });

    expect(outcome).toBe("duplicate_payment");
    expect(await db.payment.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({ status: "PAID", failureReason: "DUPLICATE_PAYMENT_REQUIRES_REFUND" });
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("REFUNDED");
  });
});
