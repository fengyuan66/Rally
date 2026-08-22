"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";

interface EquipmentListProps {
  notionId: Id<"notions">;
  userId: Id<"users">;
}

export function EquipmentList({ notionId, userId }: EquipmentListProps) {
  const items = useQuery(api.equipment.listForNotion, { notionId });
  const addItem = useMutation(api.equipment.addItem);
  const toggleChecked = useMutation(api.equipment.toggleChecked);
  const removeItem = useMutation(api.equipment.removeItem);

  const [label, setLabel] = useState("");
  const [adding, setAdding] = useState(false);

  async function handleAdd() {
    const trimmed = label.trim();
    if (!trimmed) return;
    setAdding(true);
    try {
      await addItem({ notionId, userId, label: trimmed });
      setLabel("");
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="w-80 rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <h2 className="text-lg font-bold">Equipment</h2>

      <ul className="mt-3 space-y-2">
        {items === undefined && (
          <li className="text-sm text-neutral-500">Loading…</li>
        )}
        {items?.length === 0 && (
          <li className="text-sm text-neutral-500">Nothing added yet.</li>
        )}
        {items?.map((item) => {
          const bringingYou = item.checkedBy === userId;
          const bringing = !!item.checkedBy;
          return (
            <li
              key={item._id}
              className="flex items-start justify-between gap-2 rounded-xl border border-neutral-200 px-3 py-2"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-neutral-900">{item.label}</p>
                <p className="text-xs text-neutral-500">
                  added by {item.addedByUser?.name ?? "someone"}
                </p>
                <p className="mt-1 text-xs">
                  {bringing ? (
                    <span className={bringingYou ? "font-semibold text-blue-600" : "text-neutral-600"}>
                      {bringingYou ? "You're bringing this" : `${item.checkedByUser?.name ?? "someone"} is bringing this`}
                    </span>
                  ) : (
                    <span className="text-neutral-400">no one&apos;s bringing this yet</span>
                  )}
                </p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <button
                  onClick={() => toggleChecked({ itemId: item._id, userId })}
                  className={`rounded-lg px-2 py-1 text-xs font-semibold ${
                    bringingYou
                      ? "bg-blue-600 text-white"
                      : "border border-neutral-300 text-neutral-700"
                  }`}
                >
                  {bringingYou ? "I've got it" : "I'll bring it"}
                </button>
                <button
                  onClick={() => removeItem({ itemId: item._id })}
                  className="text-xs text-neutral-400 hover:text-red-600"
                >
                  remove
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="mt-3 flex gap-2">
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") handleAdd();
          }}
          placeholder="add an item…"
          className="min-w-0 flex-1 rounded-lg border border-neutral-300 px-3 py-2 text-sm"
        />
        <button
          onClick={handleAdd}
          disabled={!label.trim() || adding}
          className="shrink-0 rounded-xl bg-blue-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
        >
          Add
        </button>
      </div>
    </div>
  );
}
