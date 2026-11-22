"use client";

import { useEffect, useState } from "react";

const FLASH_RIVALS_URL = "https://flash-poker.fr";
const DISMISS_STORAGE_KEY = "apcv-flash-rivals-promo-dismissed-until";
const DISMISS_DAYS = 14;

/**
 * Bandeau promotionnel compact (une ligne) pour Flash Rivals (flash-poker.fr),
 * l'autre application de poker d'Emeric. Affiché juste au-dessus du hero de
 * l'accueil APCV, dans une ambiance "Cognac" qui le distingue volontairement
 * du reste du site (autre produit, même famille) — volontairement minimal
 * (titre + CTA, sans texte de description) pour que nav + bandeau + hero
 * tiennent dans un seul écran, sans défilement.
 *
 * Fermeture mémorisée DISMISS_DAYS jours dans localStorage (par appareil) :
 * on ne veut pas réafficher l'encart à chaque visite une fois fermé, mais
 * pas non plus le faire disparaître définitivement. Le rendu est différé à
 * l'effet (isVisible démarre à false) pour éviter tout flash ou mismatch
 * d'hydratation côté serveur, qui ne connaît pas le localStorage du visiteur.
 */
export default function FlashRivalsPromo() {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    try {
      const dismissedUntil = localStorage.getItem(DISMISS_STORAGE_KEY);
      if (dismissedUntil && Date.now() < Number(dismissedUntil)) return;
    } catch {
      // Stockage indisponible (navigation privée…) : on affiche l'encart,
      // tant pis pour la mémorisation de la fermeture.
    }
    setIsVisible(true);
  }, []);

  function handleDismiss() {
    setIsVisible(false);
    try {
      const until = Date.now() + DISMISS_DAYS * 24 * 60 * 60 * 1000;
      localStorage.setItem(DISMISS_STORAGE_KEY, String(until));
    } catch {
      // Rien à faire : la fermeture reste simplement non mémorisée.
    }
  }

  if (!isVisible) return null;

  return (
    <section className="px-7 py-3 border-t border-white/10">
      <div className="relative max-w-5xl mx-auto overflow-hidden rounded-lg bg-gradient-to-r from-cognac-dark via-cognac to-cognac-dark text-white px-5 py-3 md:px-6 md:py-3.5 flex items-center justify-between gap-4 shadow-[0_20px_45px_-20px_rgba(138,90,43,0.55)]">
        <div className="pr-8 flex items-center gap-3 min-w-0">
          <span className="hidden sm:inline-flex flex-shrink-0 text-[0.65rem] tracking-widest uppercase text-cognac-light font-semibold border border-cognac-light/40 rounded-full px-2.5 py-1">
            À découvrir
          </span>
          <h2 className="text-sm md:text-base text-white truncate">
            Envie de pimenter vos soirées poker ?
          </h2>
        </div>

        <div className="flex items-center gap-2 flex-shrink-0">
          <a
            href={FLASH_RIVALS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="relative overflow-hidden inline-flex items-center justify-center bg-gradient-to-r from-cognac-light via-white to-cognac-light bg-[length:200%_100%] animate-shimmer motion-reduce:animate-none text-cognac-dark font-semibold px-4 py-1.5 rounded text-xs md:text-sm whitespace-nowrap transition-transform hover:scale-[1.03]"
          >
            Découvrir Flash Rivals →
          </a>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Fermer cet encart"
            className="text-white/60 hover:text-white text-lg leading-none w-7 h-7 flex items-center justify-center rounded-full hover:bg-white/10 transition-colors flex-shrink-0"
          >
            ×
          </button>
        </div>
      </div>
    </section>
  );
}
