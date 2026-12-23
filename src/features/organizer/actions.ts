"use server";

import { readOrganizerOrigin } from "@/features/producer-leads/origin";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { refresh } from "next/cache";
import type { OrgRole } from "@/generated/prisma/client";
import type { CouponInput, EventInput, OrganizerApplicationInput, TicketTypeInput, TrackingLinkInput } from "@/features/schemas";
import { db } from "@/server/db";
import { env } from "@/server/env";
import { AppError, toActionResult, type ActionResult } from "@/server/errors";
import { ACTIVE_ORG_COOKIE, getActiveMembership, requireUser } from "@/server/auth/current";
import { assertOrgPermission } from "@/server/auth/permissions";
import { rateLimit } from "@/server/rate-limit";
import { clientIp } from "@/server/client-ip";
import { getPaymentAdapter } from "@/server/payments";
import { dispatchEmailOutbox } from "@/server/email/outbox";
import { storeEventImage } from "@/server/storage";
import { cancelEvent } from "@/server/services/cancellation";
import { cancelOrganizationDeletionRequest, requestOrganizationDeletion } from "@/server/services/organization-deletion";
import { disconnectMercadoPago } from "@/server/payments/mercadopago-oauth";
import { createCoupon, createOrganizationCoupon, deleteCoupon, setCouponDisabled, updateCoupon } from "@/server/services/coupons";
import { createTrackingLink, setTrackingLinkArchived } from "@/server/services/tracking-links";
import { setEventAdTracking } from "@/server/services/ad-tracking";
import type { AdTrackingInput } from "@/lib/ad-tracking-schema";
import { acceptOrganizerTerms, recordAcceptance } from "@/server/services/terms";
import { platformPixelAccepted, sendMetaServerEvent } from "@/server/services/meta-conversions";
import { createEvent, deleteTicketType, duplicateEvent, submitEventForPublication, unpublishEvent, updateEvent, upsertTicketType } from "@/server/services/events";
import { extendEventChangeWindow } from "@/server/services/event-changes";
import { disableSeating, organizerSeatGrid, setSeatGrid, type SeatGridInput } from "@/server/services/seats";
import { addEventImage, moveEventImage, removeEventImage, updateEventImageAlt } from "@/server/services/event-images";
import { zonedLocalToUtc } from "@/lib/datetime";
import { recordWizardVisit, saveEventWizardStep, startEventDraft } from "@/server/services/event-wizard";
import { lookupPostalAddress } from "@/server/services/postal-address";
import { isDataStep, wizardToEventInput, type DataStep, type WizardStep, type WizardValues } from "./wizard-steps";
import { ZodError } from "zod";
import {
  acceptInvitation,
  acceptOwnershipTransfer,
  assignStaffToEvent,
  cancelOwnershipTransfer,
  declineOwnershipTransfer,
  requestOwnershipTransfer,
  changeMemberRole,
  connectPaymentAccount,
  declineInvitation,
  inviteMember,
  removeMember,
  resendInvitation,
  resubmitOrganizerApplication,
  setOrganizationImage,
  revokeInvitation,
  submitOrganizerApplication,
  updateOrganizationProfile,
} from "@/server/services/organizers";

async function activeOrgId(userId: string) {
  const { active } = await getActiveMembership(userId);
  if (!active) redirect("/organizador/cadastro");
  return active.organizationId;
}

async function setActiveOrg(organizationId: string) {
  (await cookies()).set(ACTIVE_ORG_COOKIE, organizationId, { path: "/", httpOnly: true, sameSite: "lax", secure: env().NODE_ENV === "production" });
}

/** Aceite dos termos do organizador pela organização (R10; agente paginas-publicas). */
async function recordOrganizerTerms(userId: string, organizationId: string) {
  const h = await headers();
  const ip = await clientIp(h);
  await recordAcceptance(db, userId, ["ORGANIZER"], { context: "ORGANIZER_SIGNUP", organizationId, ip, userAgent: h.get("user-agent") });
}

/** Aceite da versão nova dos Termos para organizadores (organização já cadastrada). O serviço exige `org:manage` nela. */
export async function acceptOrganizerTermsAction(organizationId: string, termsVersionId: string): Promise<ActionResult> {
  const user = await requireUser("/organizador");
  const res = await toActionResult(async () => {
    const h = await headers();
    await acceptOrganizerTerms(db, user, String(organizationId), String(termsVersionId), { ip: await clientIp(h), userAgent: h.get("user-agent") });
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

/**
 * Cadastro de organizador para o Meta Pixel da TICKET24 (Conversions API), só com o aceite
 * do Pixel neste navegador. Envia depois da resposta: o cadastro nunca espera o Meta.
 */
async function reportOrganizerSignupToMeta(organizationId: string) {
  const { META_PIXEL_ID: pixelId, META_CAPI_ACCESS_TOKEN: accessToken, META_CAPI_TEST_EVENT_CODE: testEventCode, APP_URL } = env();
  if (!pixelId || !accessToken) return;
  const h = await headers();
  if (!platformPixelAccepted(h.get("cookie") ?? "")) return;
  const jar = await cookies();
  const event = {
    eventName: "CompleteRegistration" as const,
    eventId: `org-${organizationId}`,
    eventSourceUrl: new URL("/organizador/cadastro", APP_URL).toString(),
    ip: await clientIp(h),
    userAgent: h.get("user-agent"),
    fbp: jar.get("_fbp")?.value,
    fbc: jar.get("_fbc")?.value,
  };
  after(() => sendMetaServerEvent({ pixelId, accessToken, testEventCode: testEventCode || undefined }, event));
}

/** Cria uma NOVA organização (primeira ou adicional) e a torna ativa. */
export async function createOrganizationAction(input: OrganizerApplicationInput): Promise<ActionResult<{ id: string }>> {
  const user = await requireUser("/organizador/organizacoes/nova");
  return toActionResult(async () => {
    await rateLimit(`org-create:${user.id}`, 5, 60 * 60_000);
    const org = await submitOrganizerApplication(db, user, input, await readOrganizerOrigin());
    await recordOrganizerTerms(user.id, org.id);
    await setActiveOrg(org.id);
    await reportOrganizerSignupToMeta(org.id);
    return { id: org.id };
  });
}

/** Reenvia o cadastro de uma organização recusada. O serviço exige `org:manage` nela. */
export async function resubmitApplicationAction(organizationId: string, input: OrganizerApplicationInput): Promise<ActionResult<{ id: string }>> {
  const user = await requireUser("/organizador/cadastro");
  return toActionResult(async () => {
    const org = await resubmitOrganizerApplication(db, user, organizationId, input);
    await recordOrganizerTerms(user.id, org.id);
    await setActiveOrg(org.id);
    return { id: org.id };
  });
}

export async function switchOrganizationAction(formData: FormData) {
  const user = await requireUser("/organizador");
  const id = String(formData.get("organizationId") ?? "");
  const { memberships } = await getActiveMembership(user.id);
  // Só troca para uma organização da qual o usuário é membro (validação no servidor).
  if (memberships.some((m) => m.organizationId === id)) await setActiveOrg(id);
  redirect("/organizador");
}

export async function saveEventAction(eventId: string | null, input: EventInput): Promise<ActionResult<{ id: string }>> {
  const user = await requireUser("/organizador/eventos");
  return toActionResult(async () => {
    const event = eventId ? await updateEvent(db, user, eventId, input) : await createEvent(db, user, await activeOrgId(user.id), input);
    return { id: event.id };
  });
}

/**
 * Edição pelo assistente (evento já enviado/publicado): o formulário inteiro vai para
 * `updateEvent`, com as mesmas regras da edição comum (alteração relevante exige
 * motivo, limites com vendas). Erro de validação volta com a mensagem do campo.
 */
export async function saveEventFromWizardAction(eventId: string, values: WizardValues, changeReason?: string): Promise<ActionResult> {
  const user = await requireUser(`/organizador/eventos/${eventId}/assistente`);
  const res = await toActionResult(async () => {
    try {
      await updateEvent(db, user, String(eventId), wizardToEventInput(values, typeof changeReason === "string" ? changeReason : undefined));
    } catch (err) {
      if (err instanceof ZodError) throw new AppError("VALIDATION", err.issues[0]?.message ?? "Dados inválidos.");
      throw err;
    }
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

/** Prorroga a janela de reembolso de uma alteração relevante (prazo no horário local do evento). */
export async function extendEventChangeAction(changeId: string, refundUntilLocal: string, reason: string): Promise<ActionResult> {
  const user = await requireUser("/organizador/eventos");
  const res = await toActionResult(async () => {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(refundUntilLocal)) throw new AppError("VALIDATION", "Informe a data e o horário do novo prazo.");
    const change = await db.eventChange.findUnique({ where: { id: changeId }, select: { event: { select: { timezone: true } } } });
    if (!change) throw new AppError("NOT_FOUND", "Alteração não encontrada.");
    await extendEventChangeWindow(db, user, changeId, { refundUntil: zonedLocalToUtc(refundUntilLocal, change.event.timezone), reason });
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

// ── Assistente de criação de evento ──

/** Etapa 1: cria (ou recupera, pela mesma `draftKey`) o rascunho na organização ativa. */
export async function startEventDraftAction(input: { draftKey: string } & Record<string, unknown>): Promise<ActionResult<{ id: string }>> {
  const user = await requireUser("/organizador/eventos/novo");
  return toActionResult(async () => {
    await rateLimit(`event-draft:${user.id}`, 30, 60 * 60_000);
    const { event } = await startEventDraft(db, user, await activeOrgId(user.id), input);
    return { id: event.id };
  });
}

/** Endereço do novo local pelo CEP (ViaCEP no servidor; o navegador só fala com o próprio site). */
export async function lookupVenuePostalCodeAction(postalCode: string) {
  const user = await requireUser("/organizador/eventos/novo");
  return toActionResult(async () => {
    await assertOrgPermission(db, user, await activeOrgId(user.id), "event:write");
    const client = (await clientIp()) ?? "local";
    await rateLimit(`organizer-cep:${user.id}:${client}`, 30, 60_000);
    return lookupPostalAddress(postalCode);
  });
}

export async function saveEventWizardStepAction(
  eventId: string,
  step: DataStep,
  input: Record<string, unknown>,
  complete: boolean,
): Promise<ActionResult<{ completed: DataStep[]; savedAt: string }>> {
  const user = await requireUser("/organizador/eventos/novo");
  return toActionResult(async () => {
    if (!isDataStep(step)) throw new AppError("VALIDATION", "Etapa inválida.");
    const { progress } = await saveEventWizardStep(db, user, eventId, step, input, { complete });
    return { completed: progress.completed, savedAt: new Date().toISOString() };
  });
}

export async function recordWizardVisitAction(eventId: string, step: WizardStep): Promise<ActionResult> {
  const user = await requireUser("/organizador/eventos/novo");
  return toActionResult(async () => {
    if (!Number.isInteger(step) || step < 1 || step > 6) throw new AppError("VALIDATION", "Etapa inválida.");
    await recordWizardVisit(db, user, eventId, step);
    return undefined;
  });
}

export async function uploadCoverAction(formData: FormData): Promise<ActionResult<{ url: string }>> {
  const user = await requireUser("/organizador/eventos");
  return toActionResult(async () => {
    const orgId = await activeOrgId(user.id);
    await assertOrgPermission(db, user, orgId, "event:write");
    const file = formData.get("file");
    if (!(file instanceof File)) throw new AppError("VALIDATION", "Selecione uma imagem.");
    const { url } = await storeEventImage(orgId, file);
    return { url };
  });
}

// Galeria de fotos do evento (event-images.ts).
export async function addEventImageAction(eventId: string, formData: FormData): Promise<ActionResult<{ id: string }>> {
  const user = await requireUser("/organizador/eventos");
  const res = await toActionResult(async () => {
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) throw new AppError("VALIDATION", "Selecione uma imagem.");
    return { id: (await addEventImage(db, user, eventId, file, String(formData.get("alt") ?? ""))).id };
  });
  if (res.ok) refresh();
  return res;
}

export async function updateEventImageAltAction(imageId: string, alt: string): Promise<ActionResult> {
  const user = await requireUser("/organizador/eventos");
  const res = await toActionResult(async () => void (await updateEventImageAlt(db, user, imageId, String(alt ?? ""))));
  if (res.ok) refresh();
  return res;
}

export async function moveEventImageAction(imageId: string, direction: "up" | "down"): Promise<ActionResult> {
  const user = await requireUser("/organizador/eventos");
  const res = await toActionResult(async () => {
    if (direction !== "up" && direction !== "down") throw new AppError("VALIDATION", "Direção inválida.");
    await moveEventImage(db, user, imageId, direction);
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

export async function removeEventImageAction(imageId: string): Promise<ActionResult> {
  const user = await requireUser("/organizador/eventos");
  const res = await toActionResult(async () => void (await removeEventImage(db, user, imageId)));
  if (res.ok) refresh();
  return res;
}

export async function saveTicketTypeAction(eventId: string, input: TicketTypeInput): Promise<ActionResult<{ id: string }>> {
  const user = await requireUser("/organizador/eventos");
  const res = await toActionResult(async () => ({ id: (await upsertTicketType(db, user, eventId, input)).id }));
  if (res.ok) refresh();
  return res;
}

export async function deleteTicketTypeAction(ticketTypeId: string): Promise<ActionResult> {
  const user = await requireUser("/organizador/eventos");
  const res = await toActionResult(async () => {
    await deleteTicketType(db, user, ticketTypeId);
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

export async function submitEventAction(eventId: string): Promise<ActionResult<{ status: string }>> {
  const user = await requireUser("/organizador/eventos");
  const res = await toActionResult(async () => ({ status: (await submitEventForPublication(db, user, eventId)).status }));
  if (res.ok) refresh();
  return res;
}

export async function unpublishEventAction(eventId: string): Promise<ActionResult<{ status: string }>> {
  const user = await requireUser("/organizador/eventos");
  const res = await toActionResult(async () => ({ status: (await unpublishEvent(db, user, eventId)).status }));
  if (res.ok) refresh();
  return res;
}

export async function duplicateEventAction(eventId: string, startsAtLocal: string): Promise<ActionResult<{ id: string }>> {
  const user = await requireUser("/organizador/eventos");
  return toActionResult(async () => ({ id: (await duplicateEvent(db, user, eventId, String(startsAtLocal ?? ""))).id }));
}

export async function cancelEventAction(eventId: string, reason: string): Promise<ActionResult<{ refunds: number }>> {
  const user = await requireUser("/organizador/eventos");
  const res = await toActionResult(async () => ({ refunds: (await cancelEvent(db, getPaymentAdapter(), user, eventId, reason)).refundIds.length }));
  if (res.ok) refresh();
  return res;
}

export async function connectPaymentAction(): Promise<ActionResult> {
  const user = await requireUser("/organizador/configuracoes");
  const res = await toActionResult(async () => {
    await connectPaymentAccount(db, user, await activeOrgId(user.id), getPaymentAdapter());
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

export async function uploadOrgImageAction(formData: FormData): Promise<ActionResult<{ url: string | null }>> {
  const user = await requireUser("/organizador/configuracoes");
  const res = await toActionResult(async () => {
    const kind = formData.get("kind");
    if (kind !== "logo" && kind !== "cover") throw new AppError("VALIDATION", "Imagem inválida.");
    const file = formData.get("file");
    if (file !== null && !(file instanceof File)) throw new AppError("VALIDATION", "Selecione uma imagem.");
    const org = await setOrganizationImage(db, user, await activeOrgId(user.id), kind, file && file.size > 0 ? file : null);
    return { url: kind === "logo" ? org.logoUrl : org.coverUrl };
  });
  if (res.ok) refresh();
  return res;
}

export async function updateOrgProfileAction(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  const user = await requireUser("/organizador/configuracoes");
  return toActionResult(async () => {
    const site = String(formData.get("websiteUrl") ?? "").trim();
    if (site && !/^https:\/\/\S+$/.test(site)) throw new AppError("VALIDATION", "Use um endereço https://");
    await updateOrganizationProfile(db, user, await activeOrgId(user.id), {
      description: String(formData.get("description") ?? "").slice(0, 2000),
      websiteUrl: site || null,
      instagramHandle: String(formData.get("instagramHandle") ?? "").replace(/^@/, "").replace(/[^A-Za-z0-9._]/g, "").slice(0, 30) || null,
    });
    return undefined;
  });
}

/**
 * O e-mail do convite já entrou na fila (EmailOutbox) na mesma transação do convite
 * (inviteMember/resendInvitation): aqui só adianta o envio. Uma falha no provedor fica
 * para as retentativas do cron e não vira erro para quem convidou; o link volta para a
 * tela de qualquer jeito.
 */
function invitationLink(token: string) {
  if (process.env.NODE_ENV !== "test") void dispatchEmailOutbox(db, { limit: 5 }).catch(() => {});
  return `${env().APP_URL}/convite/${token}`;
}

export async function inviteMemberAction(_prev: ActionResult<{ link: string }> | undefined, formData: FormData): Promise<ActionResult<{ link: string }>> {
  const user = await requireUser("/organizador/equipe");
  const res = await toActionResult(async () => {
    const orgId = await activeOrgId(user.id);
    const { token } = await inviteMember(db, user, orgId, {
      email: formData.get("email"),
      role: formData.get("role"),
      eventId: formData.get("eventId") || undefined,
    });
    return { link: invitationLink(token) };
  });
  if (res.ok) refresh();
  return res;
}

/** Gera um novo link (o anterior para de funcionar) e reenvia o e-mail. */
export async function resendInvitationAction(invitationId: string): Promise<ActionResult<{ link: string }>> {
  const user = await requireUser("/organizador/equipe");
  const res = await toActionResult(async () => {
    await rateLimit(`invite-resend:${user.id}`, 20, 60 * 60_000);
    const orgId = await activeOrgId(user.id);
    const { token } = await resendInvitation(db, user, orgId, invitationId);
    return { link: invitationLink(token) };
  });
  if (res.ok) refresh();
  return res;
}

export async function revokeInvitationAction(invitationId: string): Promise<ActionResult> {
  const user = await requireUser("/organizador/equipe");
  const res = await toActionResult(async () => {
    await revokeInvitation(db, user, await activeOrgId(user.id), invitationId);
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

export async function acceptInvitationAction(token: string): Promise<ActionResult> {
  const user = await requireUser(`/convite/${token}`);
  return toActionResult(async () => {
    const inv = await acceptInvitation(db, user, token);
    (await cookies()).set(ACTIVE_ORG_COOKIE, inv.organizationId, { path: "/", httpOnly: true, sameSite: "lax", secure: env().NODE_ENV === "production" });
    return undefined;
  });
}

export async function declineInvitationAction(token: string): Promise<ActionResult> {
  const user = await requireUser(`/convite/${token}`);
  return toActionResult(async () => {
    await declineInvitation(db, user, token);
    return undefined;
  });
}

export async function changeMemberRoleAction(userId: string, role: string): Promise<ActionResult> {
  const user = await requireUser("/organizador/equipe");
  const res = await toActionResult(async () => {
    // O serviço valida o papel recebido do cliente.
    await changeMemberRole(db, user, await activeOrgId(user.id), userId, role as OrgRole);
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

export async function assignStaffAction(eventId: string, userId: string, assign: boolean): Promise<ActionResult> {
  const user = await requireUser("/organizador/equipe");
  const res = await toActionResult(async () => {
    await assignStaffToEvent(db, user, eventId, userId, assign);
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

export async function removeMemberAction(userId: string): Promise<ActionResult> {
  const user = await requireUser("/organizador/equipe");
  const res = await toActionResult(async () => {
    await removeMember(db, user, await activeOrgId(user.id), userId);
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

// ── Cupons e links de divulgação ──

/** Cria (couponId nulo) ou edita um cupom; devolve avisos que não impedem salvar. */
/** `eventId` nulo cria cupom da organização ativa (todos os eventos). */
export async function saveCouponAction(eventId: string | null, couponId: string | null, input: CouponInput): Promise<ActionResult<{ warnings: string[] }>> {
  const user = await requireUser("/organizador/eventos");
  const res = await toActionResult(async () => {
    const { warnings } = couponId
      ? await updateCoupon(db, user, couponId, input)
      : eventId
        ? await createCoupon(db, user, eventId, input)
        : await createOrganizationCoupon(db, user, await activeOrgId(user.id), input);
    return { warnings };
  });
  if (res.ok) refresh();
  return res;
}

export async function setCouponDisabledAction(couponId: string, disabled: boolean): Promise<ActionResult> {
  const user = await requireUser("/organizador/eventos");
  const res = await toActionResult(async () => {
    await setCouponDisabled(db, user, couponId, disabled);
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

export async function deleteCouponAction(couponId: string): Promise<ActionResult> {
  const user = await requireUser("/organizador/eventos");
  const res = await toActionResult(async () => {
    await deleteCoupon(db, user, couponId);
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

export async function createTrackingLinkAction(eventId: string, input: TrackingLinkInput): Promise<ActionResult<{ url: string }>> {
  const user = await requireUser("/organizador/eventos");
  const res = await toActionResult(async () => {
    const link = await createTrackingLink(db, user, eventId, input);
    return { url: `${env().APP_URL}/r/${link.code}` };
  });
  if (res.ok) refresh();
  return res;
}

export async function setTrackingLinkArchivedAction(linkId: string, archived: boolean): Promise<ActionResult> {
  const user = await requireUser("/organizador/eventos");
  const res = await toActionResult(async () => {
    await setTrackingLinkArchived(db, user, linkId, archived);
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

// ───────────────────────────── Transferência de responsável ─────────────────────────────

/** Dono atual pede a transferência para um membro, confirmando com a senha. */
export async function requestOwnershipTransferAction(toUserId: string, password: string): Promise<ActionResult> {
  const user = await requireUser("/organizador/equipe");
  const res = await toActionResult(async () => {
    await rateLimit(`ownership-transfer:${user.id}`, 10, 60 * 60_000);
    await requestOwnershipTransfer(db, user, await activeOrgId(user.id), toUserId, password || undefined);
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

export async function cancelOwnershipTransferAction(): Promise<ActionResult> {
  const user = await requireUser("/organizador/equipe");
  const res = await toActionResult(async () => {
    await cancelOwnershipTransfer(db, user, await activeOrgId(user.id));
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

export async function acceptOwnershipTransferAction(token: string): Promise<ActionResult> {
  const user = await requireUser(`/organizador/propriedade/${token}`);
  return toActionResult(async () => {
    const { organizationId } = await acceptOwnershipTransfer(db, user, token);
    await setActiveOrg(organizationId);
    return undefined;
  });
}

export async function declineOwnershipTransferAction(token: string): Promise<ActionResult> {
  const user = await requireUser(`/organizador/propriedade/${token}`);
  return toActionResult(async () => {
    await declineOwnershipTransfer(db, user, token);
    return undefined;
  });
}

// ───────────────────────────── Exclusão da organização ─────────────────────────────

/** O responsável pede a exclusão da organização ativa (o superadmin decide). */
export async function requestOrganizationDeletionAction(password: string, reason: string): Promise<ActionResult> {
  const user = await requireUser("/organizador/configuracoes");
  const res = await toActionResult(async () => {
    await rateLimit(`org-deletion-request:${user.id}`, 10, 60 * 60_000);
    await requestOrganizationDeletion(db, user, await activeOrgId(user.id), { password: String(password ?? "") || undefined, reason: String(reason ?? "") });
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

// ───────────────────────────── Mercado Pago ─────────────────────────────

/** Desconecta a conta Mercado Pago da organização ativa (confirmando a senha). */
export async function disconnectMercadoPagoAction(password: string): Promise<ActionResult> {
  const user = await requireUser("/organizador/configuracoes");
  const res = await toActionResult(async () => {
    await rateLimit(`mp-disconnect:${user.id}`, 10, 60 * 60_000);
    await disconnectMercadoPago(db, user, await activeOrgId(user.id), { password: String(password ?? "") || undefined });
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

export async function cancelOrganizationDeletionAction(): Promise<ActionResult> {
  const user = await requireUser("/organizador/configuracoes");
  const res = await toActionResult(async () => {
    await cancelOrganizationDeletionRequest(db, user, await activeOrgId(user.id));
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

// ── Mapa de assentos (lugar marcado) ──

export async function getSeatGridAction(ticketTypeId: string) {
  const user = await requireUser("/organizador/eventos");
  return toActionResult(() => organizerSeatGrid(db, user, String(ticketTypeId)));
}

export async function saveSeatGridAction(ticketTypeId: string, grid: SeatGridInput): Promise<ActionResult> {
  const user = await requireUser("/organizador/eventos");
  const res = await toActionResult(async () => {
    await setSeatGrid(db, user, String(ticketTypeId), grid);
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

export async function disableSeatingAction(ticketTypeId: string): Promise<ActionResult> {
  const user = await requireUser("/organizador/eventos");
  const res = await toActionResult(async () => {
    await disableSeating(db, user, String(ticketTypeId));
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}

export async function setEventAdTrackingAction(eventId: string, input: AdTrackingInput): Promise<ActionResult> {
  const user = await requireUser("/organizador/eventos");
  const res = await toActionResult(async () => {
    await setEventAdTracking(db, user, String(eventId), input);
    return undefined;
  });
  if (res.ok) refresh();
  return res;
}
