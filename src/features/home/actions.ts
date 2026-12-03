"use server";

import { FEATURED_INITIAL, featuredList, featuredSlides } from "./featured";

/**
 * O resto do carrossel de destaques (depois dos FEATURED_INITIAL que vêm no HTML). Só lê
 * dados públicos, do mesmo cache da home (public-cache), então é a mesma lista da página.
 */
export async function moreFeaturedSlides() {
  return featuredSlides((await featuredList()).slice(FEATURED_INITIAL), FEATURED_INITIAL);
}
