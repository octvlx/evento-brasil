// Dados públicos da home com cache compartilhado entre instâncias (M1 da auditoria de
// desempenho): antes, cada visita refazia ~8 grupos de consultas (destaques, perto de
// você, fim de semana, organizadores, categorias, comissão, cidade).
//
// "use cache: remote": o cache em memória de uma Function quase não acerta (cada
// requisição pode cair numa instância diferente); o remoto é o da plataforma, compartilhado.
// Vida "minutes": recalcula em segundo plano depois de 1 min e expira em 1 h sem visitas.
// Só listagens: a página do evento e o checkout continuam lendo o banco a cada requisição
// (preço, disponibilidade e situação sempre conferidos no servidor na compra).
//
// Quem chama continua com `await connection()` antes: nada disto roda no build.
import "server-only";
import { cacheLife } from "next/cache";
import { db } from "../db";
import { eventsInCity, featuredEvents, featuredOrganizers, getPublicCity, listCategories, weekendEvents } from "./catalog";
import { currentPlatformCommissionRule } from "./commission";
import { featuredExternalEvents, listPublicExternalEvents } from "./external-events";

export async function cachedFeaturedEvents(limit: number) {
  "use cache: remote";
  cacheLife("minutes");
  return featuredEvents(db, limit);
}

export async function cachedFeaturedExternalEvents(limit: number) {
  "use cache: remote";
  cacheLife("minutes");
  return featuredExternalEvents(db, { limit });
}

export async function cachedEventsInCity(citySlug: string, limit: number) {
  "use cache: remote";
  cacheLife("minutes");
  return eventsInCity(db, citySlug, limit);
}

export async function cachedExternalEventsInCity(cityId: string, take: number) {
  "use cache: remote";
  cacheLife("minutes");
  return listPublicExternalEvents(db, { cityId, take });
}

export async function cachedWeekendEvents(limit: number) {
  "use cache: remote";
  cacheLife("minutes");
  return weekendEvents(db, limit);
}

export async function cachedWeekendExternalEvents(take: number) {
  "use cache: remote";
  cacheLife("minutes");
  return listPublicExternalEvents(db, { date: "fim-de-semana", take });
}

export async function cachedPublicCity(slug: string) {
  "use cache: remote";
  cacheLife("minutes");
  return getPublicCity(db, slug);
}

export async function cachedFeaturedOrganizers() {
  "use cache: remote";
  cacheLife("minutes");
  return featuredOrganizers(db);
}

export async function cachedCategories() {
  "use cache: remote";
  cacheLife("minutes");
  return listCategories(db);
}

/** Só para o texto da home: o preço cobrado usa a regra lida na hora (commission.ts). */
export async function cachedPlatformCommissionRule() {
  "use cache: remote";
  cacheLife("minutes");
  return currentPlatformCommissionRule(db);
}
