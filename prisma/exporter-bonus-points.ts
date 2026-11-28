import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/**
 * Script de LECTURE SEULE (aucune écriture) qui exporte, au format CSV
 * (délimiteur ";", lisible directement dans Excel), le détail de chaque
 * capture de bounty MTT/Deepstack déjà survenue — pour construire le
 * tableau Excel demandé par Emeric (champion, manche, busteur, points).
 *
 * Reprend exactement la même logique que walkBountyHistory (lib/ranking.ts)
 * : chaque victoire MTT/Deepstack crée un médaillon (5 ou 10 pts) qui
 * s'ajoute à ceux déjà détenus par son vainqueur (cumul illimité) ; quand ce
 * joueur est personnellement busté (MTT ou Deepstack), le busteur récupère
 * l'intégralité des points de TOUS ses médaillons actifs, qui sont alors
 * supprimés (jamais transmis au busteur).
 *
 * Pour chaque capture, imprime UNE ligne CSV avec :
 *   - Champion : le joueur busté qui détenait le(s) médaillon(s)
 *   - Médaillons capturés : liste des manches où chaque médaillon capturé
 *     avait été gagné (ex. "MTT 4 (12/09/2026) + Deepstack 2 (03/10/2026)")
 *   - Manche de capture : la manche où le champion a été busté
 *   - Date de capture
 *   - Busteur : le joueur qui a réalisé le bust
 *   - Points gagnés : total empoché par le busteur sur cette capture
 *
 * Termine par un second tableau : les médaillons ENCORE ACTIFS (jamais
 * capturés à ce jour), pour information.
 *
 * Usage : npx tsx prisma/exporter-bonus-points.ts > bonus-points.csv
 * (ou copier/coller directement la sortie console dans Excel)
 */

type MedallionToken = {
  format: "MTT" | "DEEPSTACK";
  value: number;
  originLabel: string;
  originDate: Date;
};

function csvEscape(v: string): string {
  if (v.includes(";") || v.includes('"') || v.includes("\n")) {
    return `"${v.replace(/"/g, '""')}"`;
  }
  return v;
}

function fmtDate(d: Date): string {
  return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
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

  // memberId -> liste de médaillons actifs (un token par victoire non
  // encore capturée), au lieu d'un simple compteur, pour pouvoir citer
  // l'origine exacte de chaque médaillon capturé.
  const holdings = new Map<string, MedallionToken[]>();

  const captureRows: string[] = [];
  captureRows.push(
    ["Champion (busté)", "Médaillons capturés (origine)", "Manche de capture", "Date de capture", "Busteur", "Points gagnés"]
      .map(csvEscape)
      .join(";")
  );

  for (const round of rounds) {
    const roundLabel = round.label ?? `${round.format === "MTT" ? "MTT" : "Deepstack"} ${round.number}`;
    const roundBusts = bustsByRound.get(round.id) ?? [];

    // 1) Captures, sur l'état d'AVANT cette manche.
    for (const b of roundBusts) {
      if (!b.killerMemberId) continue;
      const tokens = holdings.get(b.bustedMemberId) ?? [];
      if (tokens.length === 0) continue;

      const totalPoints = tokens.reduce((sum, t) => sum + t.value, 0);
      const origin = tokens
        .map((t) => `${t.originLabel} (${fmtDate(t.originDate)})`)
        .join(" + ");

      captureRows.push(
        [
          name(b.bustedMemberId),
          origin,
          roundLabel,
          fmtDate(round.date),
          name(b.killerMemberId),
          String(totalPoints),
        ]
          .map(csvEscape)
          .join(";")
      );

      holdings.set(b.bustedMemberId, []);
    }

    // 2) Le vainqueur de cette manche reçoit un nouveau médaillon (cumul).
    const winnerId = winnerByRound.get(round.id);
    if (winnerId) {
      const tokens = holdings.get(winnerId) ?? [];
      tokens.push({
        format: round.format as "MTT" | "DEEPSTACK",
        value: round.format === "MTT" ? 5 : 10,
        originLabel: roundLabel,
        originDate: round.date,
      });
      holdings.set(winnerId, tokens);
    }
  }

  console.log("=== Captures de bounty (points gagnés par les busteurs) ===");
  console.log(captureRows.join("\n"));

  console.log("\n=== Médaillons encore actifs (jamais capturés à ce jour) ===");
  const activeRows: string[] = [["Joueur", "Médaillons actifs (origine)", "Points actifs"].map(csvEscape).join(";")];
  for (const [memberId, tokens] of holdings) {
    if (tokens.length === 0) continue;
    const total = tokens.reduce((sum, t) => sum + t.value, 0);
    const origin = tokens.map((t) => `${t.originLabel} (${fmtDate(t.originDate)})`).join(" + ");
    activeRows.push([name(memberId), origin, String(total)].map(csvEscape).join(";"));
  }
  console.log(activeRows.length > 1 ? activeRows.join("\n") : "Aucun médaillon actif.");
}

main()
  .catch((e) => {
    console.error("Erreur :", e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
