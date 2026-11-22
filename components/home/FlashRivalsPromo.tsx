"use client";

import { useEffect, useState } from "react";

const FLASH_RIVALS_URL = "https://flash-poker.fr";
const DISMISS_STORAGE_KEY = "apcv-flash-rivals-promo-dismissed-until";
const DISMISS_DAYS = 14;

/**
 * Encart promotionnel pour Flash Rivals (flash-poker.fr), l'autre application
 * de poker d'Emeric — multivariantes, parties rapides entre amis. Affiché
 * juste sous le hero de l'accueil APCV, dans une ambiance "Cognac" qui le
 * distingue volontairement du reste du site (autre produit, même famille).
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
    <section className="px-7 py-10 border-t border-white/10">
      <div className="relative max-w-5xl mx-auto overflow-hidden rounded-lg bg-gradient-to-r from-cognac-dark via-cognac to-cognac-dark text-white p-7 md:p-9 flex flex-col md:flex-row md:items-center justify-between gap-6 shadow-[0_20px_45px_-20px_rgba(138,90,43,0.55)]">
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Fermer cet encart"
          className="absolute top-3 right-3 text-white/60 hover:text-white text-lg leading-none w-7 h-7 flex items-center justify-center rounded-full hover:bg-white/10 transition-colors"
        >
          ×
        </button>

        <div className="pr-8 md:pr-0">
          <div className="inline-flex items-center gap-2 text-[0.7rem] tracking-widest uppercase text-cognac-light font-semibold mb-2">
            À découvrir
          </div>
          <h2 className="text-xl md:text-2xl text-white">
            Envie de pimenter vos soirées poker ?
          </h2>
          <p className="text-white/80 text-sm mt-2 max-w-xl">
            Flash Rivals, l&apos;appli sœur du club, vous fait jouer en temps réel
            entre amis : Texas Hold&apos;em, variantes 6-3 et Le Tableau, Blackjack —
            des parties rapides, où que vous soyez.
          </p>
        </div>

        <a
          href={FLASH_RIVALS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="relative overflow-hidden flex-shrink-0 inline-flex items-center justify-center bg-gradient-to-r from-cognac-light via-white to-cognac-light bg-[length:200%_100%] animate-shimmer motion-reduce:animate-none text-cognac-dark font-semibold px-6 py-3 rounded text-sm whitespace-nowrap transition-transform hover:scale-[1.03]"
        >
          Découvrir Flash Rivals →
        </a>
      </div>
    </section>
  );
}
