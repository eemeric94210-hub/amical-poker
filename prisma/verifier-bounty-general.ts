import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/**
 * Script de VÉRIFICATION (lecture seule, aucune écriture) pour le NOUVEAU
 * système de bounty du classement général, tel que précisé par le bureau :
 *
 *  - MTT et Deepstack partagent UN SEUL bounty (pas un par format).
 *  - Le vainqueur du Deepstack vaut 10 pts, celui du MTT 5 pts.
 *  - Le titre ne change de mains QUE si son détenteur se fait personnellement
 *    BUSTER dans une manche MTT/Deepstack ultérieure (le busteur hérite du
 *    titre) — gagner une manche ne suffit PAS à prendre le titre à quelqu'un
 *    qui n'y a pas joué : il le garde même sans l'avoir emporté cette fois.
 *
 * Remplace prisma/verifier-bounty-mtt4.ts, qui reflétait l'ANCIEN modèle
 * ("le vainqueur de chaque manche prend le titre de son format") — obsolète
 * depuis la clarification de la règle.
 *
 * Ce script rejoue tout l'historique MTT+Deepstack, manche par manche, en
 * affichant à chaque étape qui détient le titre et pourquoi, pour pouvoir
 * suivre exactement comment on arrive au détenteur final (censé être JPL,
 * et non GULP, après le bust de GULP).
 *
 * Usage : npx tsx prisma/verifier-bounty-general.ts
 */

async function main() {
  const rounds = await prisma.round.findMany({
    where: { format: { in: ["MTT", "DEEPSTACK"] } },
    orderBy: { date: "asc" },
    select: { id: true, number: true, label: true, date: true, format: true },
  });

  if (rounds.length === 0) {
    console.log("❌ Aucune manche MTT/Deepstack trouvée.");
    return;
  }

  const roundIds = rounds.map((r) => r.id);
  const [winners, busts, members] = await Promise.all([
    prisma.result.findMany({
      where: { roundId: { in: roundIds }, position: 1 },
      select: { roundId: true, memberId: true },
    }),
    prisma.roundBust.findMany({
      where: { roundId: { in: roundIds } },
      select: { roundId: true, bustedMemberId: true, killerMemberId: true },
    }),
    prisma.member.findMany({ select: { id: true, nickname: true } }),
  ]);

  const nameOf = new Map(members.map((m) => [m.id, m.nickname]));
  const winnerByRound = new Map(winners.map((w) => [w.roundId, w.memberId]));
  const bustsByRound = new Map<string, { bustedMemberId: string; killerMemberId: string | null }[]>();
  for (const b of busts) {
    const list = bustsByRound.get(b.roundId) ?? [];
    list.push(b);
    bustsByRound.set(b.roundId, list);
  }

  let holder: string | null = null;
  let holderFormat: "MTT" | "DEEPSTACK" | null = null;

  console.log("🎯 Parcours chronologique du bounty général (MTT + Deepstack) :\n");

  for (const round of rounds) {
    const label = round.label ?? `${round.format} ${round.number}`;
    const dateStr = round.date.toISOString().slice(0, 10);
    const winnerId = winnerByRound.get(round.id) ?? null;
    const winnerName = winnerId ? nameOf.get(winnerId) ?? winnerId : "— (pas de vainqueur enregistré)";
    const roundBusts = bustsByRound.get(round.id) ?? [];

    let line = `${dateStr} — ${label} (${round.format}) — vainqueur : ${winnerName}`;

    if (!holder) {
      if (winnerId) {
        holder = winnerId;
        holderFormat = round.format as "MTT" | "DEEPSTACK";
        line += `  ⇒ 🎯 premier détenteur du bounty : ${winnerName}`;
      } else {
        line += `  (pas encore de détenteur)`;
      }
      console.log(line);
      continue;
    }

    const holderName = nameOf.get(holder) ?? holder;

    if (holder === winnerId) {
      holderFormat = round.format as "MTT" | "DEEPSTACK";
      line += `  ⇒ ${holderName} regagne, garde son bounty (valeur mise à jour sur ${round.format})`;
      console.log(line);
      continue;
    }

    const bustOfHolder = roundBusts.find((b) => b.bustedMemberId === holder);
    if (bustOfHolder) {
      const newHolderId = bustOfHolder.killerMemberId ?? winnerId;
      const newHolderName = newHolderId ? nameOf.get(newHolderId) ?? newHolderId : "— (aucun)";
      line += `  ⇒ ${holderName} (détenteur) est busté${bustOfHolder.killerMemberId ? ` par ${nameOf.get(bustOfHolder.killerMemberId) ?? bustOfHolder.killerMemberId}` : ""} : le bounty passe à ${newHolderName}`;
      holder = newHolderId;
      holderFormat = round.format as "MTT" | "DEEPSTACK";
    } else {
      line += `  (${holderName} garde son bounty — absent ou non busté sur cette manche)`;
    }
    console.log(line);
  }

  console.log("\n────────────────────────────────────────");
  if (!holder) {
    console.log("🎯 Détenteur final du bounty général : aucun.");
  } else {
    const label = holderFormat === "DEEPSTACK" ? "Deepstack (10 pts)" : "MTT (5 pts)";
    console.log(`🎯 Détenteur final du bounty général : ${nameOf.get(holder) ?? holder} — ${label}`);
  }
}

main()
  .catch((e) => {
    console.error("Erreur :", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
