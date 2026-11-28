import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/**
 * Script de VÉRIFICATION (lecture seule, aucune écriture) pour le système de
 * bounty "médaillons" du classement général, tel que décrit par le document
 * officiel du bureau "Système de points – Bounty Champions" (reçu le
 * 28/11/2026) :
 *
 *  - Chaque victoire en MTT ou Deepstack crée un NOUVEAU médaillon (5 ou 10
 *    pts) qui s'AJOUTE à ceux déjà détenus par son vainqueur — cumul
 *    illimité (plusieurs médaillons du même type possibles sur un seul
 *    joueur).
 *  - Un médaillon reste actif indéfiniment, absence comprise, jusqu'à ce que
 *    son détenteur soit personnellement busté — MTT et Deepstack partagent
 *    le même système : un médaillon gagné en MTT se récupère aussi lors
 *    d'un Deepstack, et inversement.
 *  - À la capture, le busteur reçoit l'INTÉGRALITÉ des points de bounty du
 *    joueur éliminé (somme de TOUS ses médaillons), qui les perd tous d'un
 *    coup — le busteur ne reçoit PAS de médaillon en échange.
 *  - Un médaillon fraîchement gagné n'est capturable qu'à partir de la
 *    manche SUIVANTE.
 *
 * Affiche le parcours chronologique complet (MTT et Deepstack mêlés, dans
 * l'ordre réel des manches) : qui gagne et quel médaillon il reçoit, qui est
 * busté et par qui (avec les points de bounty capturés), et l'état complet
 * des médaillons actifs après chaque manche.
 *
 * Usage : npx tsx prisma/verifier-bounty-general.ts
 */

const MEDALLION_VALUE = { MTT: 5, DEEPSTACK: 10 } as const;

type Holdings = { mtt: number; deepstack: number };

function pointsOf(h: Holdings | undefined): number {
  if (!h) return 0;
  return h.mtt * MEDALLION_VALUE.MTT + h.deepstack * MEDALLION_VALUE.DEEPSTACK;
}

function labelOf(h: Holdings | undefined): string {
  if (!h || (h.mtt === 0 && h.deepstack === 0)) return "aucun médaillon";
  const parts: string[] = [];
  if (h.mtt > 0) parts.push(`${h.mtt}× MTT`);
  if (h.deepstack > 0) parts.push(`${h.deepstack}× Deepstack`);
  return `${parts.join(" + ")} = ${pointsOf(h)} pts`;
}

async function main() {
  const rounds = await prisma.round.findMany({
    where: { format: { in: ["MTT", "DEEPSTACK"] } },
    orderBy: [{ date: "asc" }, { number: "asc" }],
    select: { id: true, number: true, label: true, date: true, format: true },
  });

  if (rounds.length === 0) {
    console.log("Aucune manche MTT/Deepstack.");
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
  const name = (id: string) => nameOf.get(id) ?? id;
  const winnerByRound = new Map(winners.map((w) => [w.roundId, w.memberId]));
  const bustsByRound = new Map<string, { bustedMemberId: string; killerMemberId: string | null }[]>();
  for (const b of busts) {
    const list = bustsByRound.get(b.roundId) ?? [];
    list.push(b);
    bustsByRound.set(b.roundId, list);
  }

  const holdings = new Map<string, Holdings>();

  for (const round of rounds) {
    const label = round.label ?? `${round.format} ${round.number}`;
    const dateStr = round.date.toISOString().slice(0, 10);
    const winnerId = winnerByRound.get(round.id) ?? null;
    const roundBusts = bustsByRound.get(round.id) ?? [];

    console.log(`\n═══ ${dateStr} — ${label} (${round.format}) ═══`);
    console.log(`   Vainqueur : ${winnerId ? name(winnerId) : "— (pas de vainqueur enregistré)"}`);

    // 1) Captures, sur l'état d'AVANT cette manche.
    for (const b of roundBusts) {
      if (!b.killerMemberId) continue;
      const h = holdings.get(b.bustedMemberId);
      const pts = pointsOf(h);
      if (pts > 0) {
        console.log(
          `   💥 ${name(b.killerMemberId)} buste ${name(b.bustedMemberId)} (qui détenait ${labelOf(h)}) ⇒ +${pts} pts pour ${name(
            b.killerMemberId
          )}, médaillons de ${name(b.bustedMemberId)} supprimés`
        );
        holdings.set(b.bustedMemberId, { mtt: 0, deepstack: 0 });
      }
    }

    // 2) Le vainqueur reçoit un nouveau médaillon (cumul).
    if (winnerId) {
      const before = holdings.get(winnerId) ?? { mtt: 0, deepstack: 0 };
      const next = { ...before };
      if (round.format === "MTT") next.mtt += 1;
      else next.deepstack += 1;
      holdings.set(winnerId, next);
      console.log(`   🎯 ${name(winnerId)} reçoit un médaillon ${round.format} ⇒ détient désormais ${labelOf(next)}`);
    }
  }

  console.log("\n────────────────────────────────────────");
  console.log("État final des médaillons actifs :");
  const holders = [...holdings.entries()].filter(([, h]) => h.mtt > 0 || h.deepstack > 0);
  if (holders.length === 0) {
    console.log("   Aucun joueur ne détient de médaillon actif.");
  } else {
    holders
      .sort((a, b) => pointsOf(b[1]) - pointsOf(a[1]))
      .forEach(([memberId, h]) => {
        console.log(`   🎯 ${name(memberId)} : ${labelOf(h)}`);
      });
  }
}

main()
  .catch((e) => {
    console.error("Erreur :", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
