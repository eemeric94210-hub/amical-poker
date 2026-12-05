import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions, hasRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const ROUND_FORMATS = ["MTT", "DEEPSTACK", "CFEPA", "SITNGO"] as const;

const patchSchema = z.object({
  date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide (AAAA-MM-JJ).")
    .optional(),
  openTime: z.string().trim().min(1).max(20).optional(),
  startTime: z.string().trim().min(1).max(20).optional(),
  location: z.string().trim().min(1).max(200).optional(),
  format: z.enum(ROUND_FORMATS).optional(),
  maxSeats: z.coerce.number().int().min(1).max(500).optional(),
  label: z.string().trim().max(120).nullable().optional(),
});

/**
 * PATCH /api/admin/rounds/:id — modifie les informations d'une manche déjà
 * créée (date, horaires, lieu, format, nombre de places, libellé). Réservé
 * RESPONSABLE+ (même seuil que la saisie des résultats et l'ajout d'un
 * joueur sur place, voir app/calendrier/manche/[id]/page.tsx) — affiché via
 * components/EditRoundPanel.tsx.
 *
 * Changer le format en quittant DEEPSTACK efface Round.groupId et
 * day2AutoRegisteredAt : sans ça, une manche qui n'est plus un Deepstack
 * resterait rattachée à son Day 2 (ou inversement) et le cron de
 * qualification automatique du lendemain (voir lib/deepstackDay2.ts, qui ne
 * considère que format === "DEEPSTACK") pourrait rester déclenché par erreur
 * sur une manche sœur restée au format Deepstack. On ne touche jamais
 * linkedDeepstackRoundId ici : un Sit&Go lié garde son lien même si on
 * corrige par ailleurs la manche Deepstack à laquelle il se rattache.
 */
export async function PATCH(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const session = await getServerSession(authOptions);
  if (!session?.user || !hasRole((session.user as any).role, "RESPONSABLE")) {
    return NextResponse.json({ error: "Droits insuffisants" }, { status: 403 });
  }

  const existing = await prisma.round.findUnique({ where: { id: params.id } });
  if (!existing) {
    return NextResponse.json({ error: "Manche introuvable" }, { status: 404 });
  }

  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Requête invalide." },
      { status: 400 }
    );
  }

  const data: Record<string, unknown> = {};
  if (parsed.data.date !== undefined) {
    data.date = new Date(`${parsed.data.date}T00:00:00.000Z`);
  }
  if (parsed.data.openTime !== undefined) data.openTime = parsed.data.openTime;
  if (parsed.data.startTime !== undefined) data.startTime = parsed.data.startTime;
  if (parsed.data.location !== undefined) data.location = parsed.data.location;
  if (parsed.data.maxSeats !== undefined) data.maxSeats = parsed.data.maxSeats;
  if (parsed.data.label !== undefined) data.label = parsed.data.label || null;
  if (parsed.data.format !== undefined) {
    data.format = parsed.data.format;
    if (existing.format === "DEEPSTACK" && parsed.data.format !== "DEEPSTACK") {
      data.groupId = null;
      data.day2AutoRegisteredAt = null;
    }
  }
  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: "Rien à mettre à jour." }, { status: 400 });
  }

  const round = await prisma.round.update({ where: { id: params.id }, data });

  // Une manche qui quitte le format DEEPSTACK ne doit plus avoir de Sit&Go
  // lié (voir Round.linkedDeepstackRoundId) : un Sit&Go ne se joue qu'en
  // marge d'un VRAI Day 2 de Deepstack. On supprime silencieusement ce(s)
  // Sit&Go orphelin(s) s'ils n'ont encore ni inscription ni résultat (cas
  // normal, puisqu'ils datent d'avant le changement de format) ; s'ils ont
  // déjà des inscrits ou un journal de busts, on les laisse en l'état pour
  // ne jamais perdre de données sans intervention explicite (voir DELETE
  // ci-dessous pour une suppression manuelle dans ce cas).
  if (existing.format === "DEEPSTACK" && parsed.data.format && parsed.data.format !== "DEEPSTACK") {
    const orphanSitngos = await prisma.round.findMany({
      where: { linkedDeepstackRoundId: params.id, format: "SITNGO" },
      select: { id: true },
    });
    for (const sitngo of orphanSitngos) {
      const [regCount, resCount, bustCount] = await Promise.all([
        prisma.roundRegistration.count({ where: { roundId: sitngo.id } }),
        prisma.result.count({ where: { roundId: sitngo.id } }),
        prisma.roundBust.count({ where: { roundId: sitngo.id } }),
      ]);
      if (regCount === 0 && resCount === 0 && bustCount === 0) {
        await prisma.roundOperationLog.deleteMany({ where: { roundId: sitngo.id } });
        await prisma.round.delete({ where: { id: sitngo.id } });
      }
    }
  }

  return NextResponse.json(round);
}

/**
 * DELETE /api/admin/rounds/:id — supprime une manche. Réservé à l'admin
 * (seuil plus strict que PATCH ci-dessus : suppression irréversible).
 * Refuse si la manche a déjà des inscriptions, résultats ou busts — pour ne
 * jamais effacer silencieusement de vraies données ; sert surtout à nettoyer
 * une manche créée par erreur, ou un Sit&Go devenu orphelin (voir PATCH
 * ci-dessus pour le nettoyage automatique au changement de format).
 */
export async function DELETE(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const session = await getServerSession(authOptions);
  if (!session?.user || !hasRole((session.user as any).role, "ADMIN")) {
    return NextResponse.json({ error: "Droits insuffisants" }, { status: 403 });
  }

  const existing = await prisma.round.findUnique({ where: { id: params.id } });
  if (!existing) {
    return NextResponse.json({ error: "Manche introuvable" }, { status: 404 });
  }

  // Une inscription ANNULÉE (désinscription) ne bloque pas la suppression —
  // seule une inscription encore active (INSCRIT/LISTE_ATTENTE) protège la
  // manche. Les lignes ANNULE restantes sont nettoyées ci-dessous avec le
  // reste de l'historique, puisque la manche elle-même disparaît.
  const [activeRegCount, resCount, bustCount] = await Promise.all([
    prisma.roundRegistration.count({ where: { roundId: params.id, status: { not: "ANNULE" } } }),
    prisma.result.count({ where: { roundId: params.id } }),
    prisma.roundBust.count({ where: { roundId: params.id } }),
  ]);
  if (activeRegCount > 0 || resCount > 0 || bustCount > 0) {
    return NextResponse.json(
      { error: "Impossible de supprimer : des inscriptions actives, résultats ou busts existent déjà pour cette manche." },
      { status: 400 }
    );
  }

  await prisma.roundOperationLog.deleteMany({ where: { roundId: params.id } });
  await prisma.roundRegistration.deleteMany({ where: { roundId: params.id } });
  await prisma.round.delete({ where: { id: params.id } });

  return NextResponse.json({ ok: true });
}
