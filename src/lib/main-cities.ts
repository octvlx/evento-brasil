interface CityCount {
  name: string;
  isFeatured: boolean;
  events: number;
}

/**
 * Cidades do topo de /cidades: as marcadas como destaque no admin (até `max`) e, para completar
 * `target`, as com mais eventos. Lista curta sem destaque marcado não ganha a seção: ela só
 * repetiria a relação completa logo abaixo.
 */
export function mainCities<T extends CityCount>(cities: T[], target = 4, max = 8): T[] {
  const busiest = [...cities].sort((a, b) => b.events - a.events || a.name.localeCompare(b.name, "pt-BR"));
  const featured = busiest.filter((c) => c.isFeatured).slice(0, max);
  if (cities.length <= target) return featured;
  return [...featured, ...busiest.filter((c) => !c.isFeatured).slice(0, Math.max(0, target - featured.length))];
}
