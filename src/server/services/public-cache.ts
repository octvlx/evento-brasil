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
//
// Na suíte E2E isolada (E2E_ISOLATED=1) o cache fica desligado: os testes gravam direto no
// banco e conferem a home em seguida, sem esperar a renovação.
import "server-only";
import { cacheLife } from "next/cache";
import { db } from "../db";
import { busiestCitySlug, eventsInCity, featuredEvents, featuredOrganizers, getPublicCity, listCategories, weekendEvents } from "./catalog";
import { currentPlatformCommissionRule } from "./commission";
import { featuredExternalEvents, listPublicExternalEvents } from "./external-events";

async function cachedFeaturedEventsRemote(limit: number) {
  "use cache: remote";
  cacheLife("minutes");
  return featuredEvents(db, limit);
}

async function cachedFeaturedExternalEventsRemote(limit: number) {
  "use cache: remote";
  cacheLife("minutes");
  return featuredExternalEvents(db, { limit });
}

async function cachedEventsInCityRemote(citySlug: string, limit: number) {
  "use cache: remote";
  cacheLife("minutes");
  return eventsInCity(db, citySlug, limit);
}

async function cachedExternalEventsInCityRemote(cityId: string, take: number) {
  "use cache: remote";
  cacheLife("minutes");
  return listPublicExternalEvents(db, { cityId, take });
}

async function cachedWeekendEventsRemote(limit: number) {
  "use cache: remote";
  cacheLife("minutes");
  return weekendEvents(db, limit);
}

async function cachedWeekendExternalEventsRemote(take: number) {
  "use cache: remote";
  cacheLife("minutes");
  return listPublicExternalEvents(db, { date: "fim-de-semana", take });
}

async function cachedPublicCityRemote(slug: string) {
  "use cache: remote";
  cacheLife("minutes");
  return getPublicCity(db, slug);
}

async function cachedBusiestCitySlugRemote() {
  "use cache: remote";
  cacheLife("minutes");
  return busiestCitySlug(db);
}

async function cachedFeaturedOrganizersRemote() {
  "use cache: remote";
  cacheLife("minutes");
  return featuredOrganizers(db);
}

async function cachedCategoriesRemote() {
  "use cache: remote";
  cacheLife("minutes");
  return listCategories(db);
}

async function cachedPlatformCommissionRuleRemote() {
  "use cache: remote";
  cacheLife("minutes");
  return currentPlatformCommissionRule(db);
}

const bypass = process.env.E2E_ISOLATED === "1";

export const cachedFeaturedEvents = bypass ? (limit: number) => featuredEvents(db, limit) : cachedFeaturedEventsRemote;
export const cachedFeaturedExternalEvents = bypass ? (limit: number) => featuredExternalEvents(db, { limit }) : cachedFeaturedExternalEventsRemote;
export const cachedEventsInCity = bypass ? (citySlug: string, limit: number) => eventsInCity(db, citySlug, limit) : cachedEventsInCityRemote;
export const cachedExternalEventsInCity = bypass ? (cityId: string, take: number) => listPublicExternalEvents(db, { cityId, take }) : cachedExternalEventsInCityRemote;
export const cachedWeekendEvents = bypass ? (limit: number) => weekendEvents(db, limit) : cachedWeekendEventsRemote;
export const cachedWeekendExternalEvents = bypass ? (take: number) => listPublicExternalEvents(db, { date: "fim-de-semana", take }) : cachedWeekendExternalEventsRemote;
export const cachedBusiestCitySlug = bypass ? () => busiestCitySlug(db) : cachedBusiestCitySlugRemote;
export const cachedPublicCity = bypass ? (slug: string) => getPublicCity(db, slug) : cachedPublicCityRemote;
export const cachedFeaturedOrganizers = bypass ? () => featuredOrganizers(db) : cachedFeaturedOrganizersRemote;
export const cachedCategories = bypass ? () => listCategories(db) : cachedCategoriesRemote;
/** Só para o texto da home: o preço cobrado usa a regra lida na hora (commission.ts). */
export const cachedPlatformCommissionRule = bypass ? () => currentPlatformCommissionRule(db) : cachedPlatformCommissionRuleRemote;
