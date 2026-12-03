"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

const FORMAT_LABEL: Record<string, string> = {
  MTT: "MTT",
  DEEPSTACK: "Deepstack",
  CFEPA: "CFEPA",
  SITNGO: "Sit&Go",
};
const FORMATS = Object.keys(FORMAT_LABEL);

/**
 * Panneau "Modifier la manche", affiché sur la fiche de toute manche
 * (app/calendrier/manche/[id]/page.tsx) — réservé au bureau, aux
 * responsables et à l'admin (canEnterResults, même seuil que
 * AdminRegisterPanel). Replié par défaut pour ne pas encombrer la page ;
 * un clic sur "Modifier" révèle le formulaire pré-rempli avec les valeurs
 * actuelles. Enregistre via PATCH /api/admin/rounds/:id (voir ce fichier
 * pour les règles côté serveur, notamment le nettoyage du groupId quand on
 * quitte le format Deepstack).
 */
export default function EditRoundPanel({
  roundId,
  initialDate,
  initialOpenTime,
  initialStartTime,
  initialLocation,
  initialFormat,
  initialMaxSeats,
  initialLabel,
}: {
  roundId: string;
  initialDate: string; // "AAAA-MM-JJ"
  initialOpenTime: string;
  initialStartTime: string;
  initialLocation: string;
  initialFormat: string;
  initialMaxSeats: number;
  initialLabel: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(initialDate);
  const [openTime, setOpenTime] = useState(initialOpenTime);
  const [startTime, setStartTime] = useState(initialStartTime);
  const [location, setLocation] = useState(initialLocation);
  const [format, setFormat] = useState(initialFormat);
  const [maxSeats, setMaxSeats] = useState(String(initialMaxSeats));
  const [label, setLabel] = useState(initialLabel);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const leavingDeepstack = initialFormat === "DEEPSTACK" && format !== "DEEPSTACK";

  async function handleSave() {
    setSaving(true);
    setError(null);
    setSaved(false);
    const res = await fetch(`/api/admin/rounds/${roundId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        date,
        openTime,
        startTime,
        location,
        format,
        maxSeats: Number(maxSeats),
        label: label.trim() ? label.trim() : null,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      setError(typeof data.error === "string" ? data.error : "La modification a échoué.");
      return;
    }
    setSaved(true);
    router.refresh();
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="text-xs text-sage underline underline-offset-4 mb-6 -mt-1 inline-block"
      >
        Modifier la manche
      </button>
    );
  }

  return (
    <div className="mb-8 border border-ink/15 bg-ink/[0.03] rounded-lg p-4">
      <h2 className="text-base font-serif font-semibold mb-1">Modifier la manche</h2>
      <p className="text-xs text-sage mb-3">
        Réservé au bureau, aux responsables et à l&apos;admin.
      </p>
      {error && (
        <div className="mb-3 border border-red-300 bg-red-50 text-red-700 text-sm rounded-lg px-3 py-2">
          {error}
        </div>
      )}
      {saved && !error && (
        <div className="mb-3 border border-forest/30 bg-forest/5 text-forest text-sm rounded-lg px-3 py-2">
          Enregistré.
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 mb-3">
        <label className="text-xs text-sage">
          Date
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="mt-1 w-full border border-ink/15 rounded px-3 py-2 text-sm bg-white"
          />
        </label>
        <label className="text-xs text-sage">
          Format
          <select
            value={format}
            onChange={(e) => setFormat(e.target.value)}
            className="mt-1 w-full border border-ink/15 rounded px-3 py-2 text-sm bg-white"
          >
            {FORMATS.map((f) => (
              <option key={f} value={f}>
                {FORMAT_LABEL[f]}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-sage">
          Ouverture des portes
          <input
            type="text"
            value={openTime}
            onChange={(e) => setOpenTime(e.target.value)}
            placeholder="20h15"
            className="mt-1 w-full border border-ink/15 rounded px-3 py-2 text-sm bg-white"
          />
        </label>
        <label className="text-xs text-sage">
          Début de la manche
          <input
            type="text"
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
            placeholder="20h45"
            className="mt-1 w-full border border-ink/15 rounded px-3 py-2 text-sm bg-white"
          />
        </label>
        <label className="text-xs text-sage col-span-2">
          Lieu
          <input
            type="text"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            className="mt-1 w-full border border-ink/15 rounded px-3 py-2 text-sm bg-white"
          />
        </label>
        <label className="text-xs text-sage">
          Places
          <input
            type="number"
            min={1}
            step={1}
            value={maxSeats}
            onChange={(e) => setMaxSeats(e.target.value)}
            className="mt-1 w-full border border-ink/15 rounded px-3 py-2 text-sm bg-white"
          />
        </label>
        <label className="text-xs text-sage">
          Libellé (facultatif)
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="ex. Deepstack 2 — Day 1"
            className="mt-1 w-full border border-ink/15 rounded px-3 py-2 text-sm bg-white"
          />
        </label>
      </div>
      {leavingDeepstack && (
        <p className="text-xs text-burgundy mb-3">
          Cette manche quitte le format Deepstack : elle sera détachée de son
          Day 1/Day 2 (qualification automatique du lendemain désactivée pour
          elle). Pense à faire le même changement sur l&apos;autre date si les
          deux faisaient partie du même week-end Deepstack.
        </p>
      )}
      <div className="flex items-center gap-2">
        <button
          onClick={handleSave}
          disabled={saving}
          className="text-xs bg-forest text-white rounded px-4 py-2.5 font-medium disabled:opacity-50"
        >
          {saving ? "…" : "Enregistrer"}
        </button>
        <button
          onClick={() => setOpen(false)}
          className="text-xs text-sage px-2 py-2.5"
        >
          Fermer
        </button>
      </div>
    </div>
  );
}
