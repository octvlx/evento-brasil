"use server";

import { refresh } from "next/cache";
import { db } from "@/server/db";
import { requireUser } from "@/server/auth/current";
import { toActionResult, type ActionResult } from "@/server/errors";
import { rateLimit } from "@/server/rate-limit";
import {
  checkInTicket,
  checkinCounters,
  checkinOfflinePackage,
  checkinOfflinePackagePage,
  manualCheckIn,
  searchManualCheckin,
  setCheckinOpening,
  syncOfflineCheckins,
  type CheckinResponse,
  type ManualCheckinMatch,
  type OfflineEntry,
  type OfflinePackagePage,
  type OfflinePackageStart,
  type OfflineSyncItem,
} from "@/server/services/checkin";

export async function checkInAction(eventId: string, payload: string): Promise<ActionResult<CheckinResponse>> {
  const user = await requireUser(`/check-in/${eventId}`);
  return toActionResult(async () => {
    // Limite generoso por operador (protege contra força bruta de tokens).
    await rateLimit(`checkin:${user.id}`, 120, 60_000);
    // Sem recontar o evento a cada leitura: o leitor soma a própria entrada e busca os
    // contadores com checkinCountersAction (M5 da auditoria de desempenho).
    return checkInTicket(db, user, eventId, payload.slice(0, 200), new Date(), { skipCounters: true });
  });
}

/** Entrada sem QR: busca por nome, e-mail ou código, só neste evento (dados mínimos). */
export async function manualSearchAction(eventId: string, query: string): Promise<ActionResult<ManualCheckinMatch[]>> {
  const user = await requireUser(`/check-in/${eventId}`);
  return toActionResult(async () => {
    // Busca devolve dados pessoais: limite apertado por operador contra varredura da lista.
    await rateLimit(`checkin-manual-search:${user.id}`, 30, 60_000);
    return searchManualCheckin(db, user, eventId, query);
  });
}

/** Entrada sem QR: documento conferido e motivo escolhido pela equipe. */
export async function manualCheckInAction(eventId: string, input: { code: string; reason: string; documentChecked: boolean }): Promise<ActionResult<CheckinResponse>> {
  const user = await requireUser(`/check-in/${eventId}`);
  return toActionResult(async () => {
    await rateLimit(`checkin-manual:${user.id}`, 20, 60_000);
    return manualCheckIn(db, user, eventId, input);
  });
}

/** Entradas / ingressos válidos do evento, para o leitor atualizar a cada poucos segundos. */
export async function checkinCountersAction(eventId: string): Promise<ActionResult<{ admitted: number; total: number }>> {
  const user = await requireUser(`/check-in/${eventId}`);
  return toActionResult(async () => {
    // O leitor pede a cada 15 s: 240/h por aparelho; o teto cobre alguns aparelhos do mesmo operador.
    await rateLimit(`checkin-counters:${user.id}`, 1000, 60 * 60_000);
    return checkinCounters(db, user, eventId);
  });
}

/** Lista para validar sem internet (hashes dos QR do evento): cabeçalho e primeira página. */
export async function offlinePackageAction(eventId: string): Promise<ActionResult<OfflinePackageStart>> {
  const user = await requireUser(`/check-in/${eventId}`);
  return toActionResult(async () => {
    await rateLimit(`checkin-offline-pkg:${user.id}`, 30, 60 * 60_000);
    return checkinOfflinePackage(db, user, eventId);
  });
}

/** Páginas seguintes da lista offline. Limite próprio: um evento grande tem dezenas de páginas. */
export async function offlinePackagePageAction(eventId: string, cursor: string): Promise<ActionResult<OfflinePackagePage>> {
  const user = await requireUser(`/check-in/${eventId}`);
  return toActionResult(async () => {
    await rateLimit(`checkin-offline-page:${user.id}`, 1000, 60 * 60_000);
    return checkinOfflinePackagePage(db, user, eventId, cursor);
  });
}

/** Envia as leituras feitas sem internet; o servidor valida cada uma como no check-in online. */
export async function syncOfflineAction(eventId: string, entries: OfflineEntry[]): Promise<ActionResult<{ items: OfflineSyncItem[]; counters: { admitted: number; total: number } }>> {
  const user = await requireUser(`/check-in/${eventId}`);
  return toActionResult(async () => {
    await rateLimit(`checkin-offline-sync:${user.id}`, 120, 60 * 60_000);
    return syncOfflineCheckins(db, user, eventId, entries);
  });
}

/** Abertura da portaria: quantos minutos antes do início (quem edita o evento). */
export async function setCheckinOpeningAction(eventId: string, minutes: number): Promise<ActionResult<{ minutes: number }>> {
  const user = await requireUser(`/check-in/${eventId}`);
  const res = await toActionResult(() => setCheckinOpening(db, user, eventId, Number(minutes)));
  if (res.ok) refresh();
  return res;
}
