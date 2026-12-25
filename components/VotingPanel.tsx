"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { PickedPlace, PlacePicker } from "@/components/PlacePicker";

interface VotingPanelProps {
  notionId: Id<"notions">;
  /** Used to seed the "attach a place" search for a vote option. */
  location: { lat: number; lng: number } | null;
  /** Moves the room map to an option's location. */
  onViewOnMap: (spot: { lat: number; lng: number; name: string }) => void;
}

export function VotingPanel({ notionId, location, onViewOnMap }: VotingPanelProps) {
  const votes = useQuery(api.votes.listForNotion, { notionId });
  const createVote = useMutation(api.votes.createVote);

  const [showForm, setShowForm] = useState(false);
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function updateOption(i: number, value: string) {
    setOptions((prev) => prev.map((o, idx) => (idx === i ? value : o)));
  }

  function addOption() {
    setOptions((prev) => [...prev, ""]);
  }

  async function handleCreate() {
    setError(null);
    const trimmedOptions = options.map((o) => o.trim()).filter((o) => o.length > 0);
    if (!question.trim() || trimmedOptions.length < 2) {
      setError("Add a question and at least 2 options.");
      return;
    }
    setCreating(true);
    try {
      await createVote({ notionId, question: question.trim(), options: trimmedOptions });
      setQuestion("");
      setOptions(["", ""]);
      setShowForm(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't create vote");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">Votes</h2>
        <button
          onClick={() => setShowForm((s) => !s)}
          className="rounded-xl bg-blue-600 px-3 py-1 text-sm font-semibold text-white"
        >
          {showForm ? "Cancel" : "New vote"}
        </button>
      </div>

      {showForm && (
        <div className="mt-3 space-y-2 rounded-xl bg-neutral-50 p-3">
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Question (e.g. Where should we eat?)"
            className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          />
          {options.map((opt, i) => (
            <input
              key={i}
              value={opt}
              onChange={(e) => updateOption(i, e.target.value)}
              placeholder={`Option ${i + 1}`}
              className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
            />
          ))}
          <button onClick={addOption} className="text-sm font-semibold text-blue-600">
            + Add option
          </button>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button
            onClick={handleCreate}
            disabled={creating}
            className="w-full rounded-xl bg-blue-600 py-2 font-semibold text-white disabled:opacity-50"
          >
            {creating ? "Creating…" : "Create vote"}
          </button>
        </div>
      )}

      <div className="mt-3 space-y-3">
        {votes === undefined && <p className="text-sm text-neutral-400">Loading votes…</p>}
        {votes && votes.length === 0 && !showForm && (
          <p className="text-sm text-neutral-400">No votes yet.</p>
        )}
        {votes?.map((v) => (
          <VoteCard key={v._id} notionId={notionId} voteId={v._id} location={location} onViewOnMap={onViewOnMap} />
        ))}
      </div>
    </div>
  );
}

function VoteCard({
  notionId,
  voteId,
  location,
  onViewOnMap,
}: VotingPanelProps & { voteId: Id<"votes"> }) {
  // `myOptionIndex` in the result is the signed-in user's own ballot.
  const results = useQuery(api.votes.results, { voteId });
  const castBallot = useMutation(api.votes.castBallot);
  const setOptionGeotag = useMutation(api.votes.setOptionGeotag);
  const [voting, setVoting] = useState<number | null>(null);
  const [locatingOption, setLocatingOption] = useState<number | null>(null);

  if (!results) return null;

  const maxCount = Math.max(1, ...results.counts);

  async function handleVote(optionIndex: number) {
    setVoting(optionIndex);
    try {
      await castBallot({ voteId, optionIndex });
    } finally {
      setVoting(null);
    }
  }

  async function handlePickGeotag(optionIndex: number, place: PickedPlace | null) {
    if (!place) return;
    await setOptionGeotag({
      notionId,
      voteId,
      optionIndex,
      geotag: { lat: place.lat, lng: place.lng, placeId: place.placeId ?? undefined, label: place.name },
    });
    setLocatingOption(null);
  }

  async function handleClearGeotag(optionIndex: number) {
    await setOptionGeotag({ notionId, voteId, optionIndex, geotag: null });
  }

  return (
    <div className="rounded-xl border border-neutral-200 p-3">
      <p className="font-semibold">{results.question}</p>
      <div className="mt-2 space-y-2">
        {results.options.map((opt, i) => {
          const count = results.counts[i];
          const pct = (count / maxCount) * 100;
          const isMine = results.myOptionIndex === i;
          const geotag = results.optionGeotags[i];
          return (
            <div key={i}>
              <div className="flex items-stretch gap-1">
                <button
                  onClick={() => handleVote(i)}
                  disabled={voting !== null}
                  className={`relative w-full overflow-hidden rounded-lg border px-3 py-2 text-left text-sm disabled:opacity-70 ${
                    isMine ? "border-blue-600 bg-blue-50" : "border-neutral-300"
                  }`}
                >
                  <div
                    className="absolute inset-y-0 left-0 bg-blue-100"
                    style={{ width: `${pct}%` }}
                  />
                  <div className="relative flex items-center justify-between">
                    <span>
                      {isMine && "✓ "}
                      {opt}
                    </span>
                    <span className="text-neutral-500">{count}</span>
                  </div>
                </button>
                <button
                  onClick={() => setLocatingOption(locatingOption === i ? null : i)}
                  aria-label="Attach location"
                  className={`shrink-0 rounded-lg border px-2 text-sm ${
                    locatingOption === i
                      ? "border-violet-600 bg-violet-50"
                      : "border-neutral-200"
                  }`}
                >
                  📍
                </button>
              </div>

              {geotag && (
                <div className="mt-1 flex items-center gap-2 rounded-lg bg-blue-50 px-2 py-1 text-xs">
                  <span className="min-w-0 flex-1 truncate text-blue-700">📍 {geotag.label || "Unnamed spot"}</span>
                  <button
                    onClick={() => onViewOnMap({ lat: geotag.lat, lng: geotag.lng, name: geotag.label || opt })}
                    className="shrink-0 font-semibold text-blue-700 underline"
                  >
                    View on map
                  </button>
                  <button
                    onClick={() => handleClearGeotag(i)}
                    className="shrink-0 font-semibold text-blue-700 underline"
                  >
                    Clear
                  </button>
                </div>
              )}

              {locatingOption === i && (
                <div className="mt-1">
                  <PlacePicker
                    location={location}
                    value={null}
                    onChange={(place) => handlePickGeotag(i, place)}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-neutral-400">{results.totalBallots === 1 ? "1 vote" : `${results.totalBallots} votes`}</p>
    </div>
  );
}
