"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";

interface BillSplitPanelProps {
  notionId: Id<"notions">;
  userId: Id<"users">;
}

function formatDollars(cents: number) {
  return (cents / 100).toLocaleString(undefined, {
    style: "currency",
    currency: "USD",
  });
}

export function BillSplitPanel({ notionId, userId }: BillSplitPanelProps) {
  const notion = useQuery(api.notions.get, { notionId });
  const expenses = useQuery(api.expenses.listForNotion, { notionId });
  const addExpense = useMutation(api.expenses.addExpense);

  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleAdd() {
    const trimmedDescription = description.trim();
    const dollars = Number(amount);
    if (!trimmedDescription) {
      setError("Add a description");
      return;
    }
    if (!Number.isFinite(dollars) || dollars <= 0) {
      setError("Enter a valid amount");
      return;
    }
    const amountCents = Math.round(dollars * 100);
    setSubmitting(true);
    setError(null);
    try {
      await addExpense({ notionId, paidBy: userId, description: trimmedDescription, amountCents });
      setDescription("");
      setAmount("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setSubmitting(false);
    }
  }

  if (!notion || !expenses) {
    return (
      <div className="w-80 rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
        <p className="text-sm text-neutral-500">Loading…</p>
      </div>
    );
  }

  const members = notion.members;
  const memberCount = members.length || 1;
  const totalCents = expenses.reduce((sum: number, e) => sum + e.amountCents, 0);
  // Even split: each member's fair share is the total divided evenly.
  // Balance = amount a member paid minus their fair share.
  // Positive balance = owed money by the group; negative = owes the group.
  const fairShareCents = totalCents / memberCount;

  const paidByMember = new Map<string, number>();
  for (const e of expenses) {
    paidByMember.set(e.paidBy, (paidByMember.get(e.paidBy) ?? 0) + e.amountCents);
  }

  const balances = members.map((m) => {
    const paidCents = paidByMember.get(m.userId) ?? 0;
    return {
      userId: m.userId,
      name: m.user?.name ?? "someone",
      paidCents,
      balanceCents: paidCents - fairShareCents,
    };
  });

  return (
    <div className="w-80 rounded-2xl border border-neutral-200 bg-white p-4 shadow-xl">
      <h2 className="text-lg font-bold">Split the bill</h2>

      <div className="mt-3 space-y-1">
        {expenses.length === 0 && (
          <p className="text-sm text-neutral-500">No expenses yet.</p>
        )}
        {expenses.map((e) => (
          <div key={e._id} className="flex items-center justify-between text-sm">
            <span className="text-neutral-800">
              {e.description}{" "}
              <span className="text-neutral-500">— {e.payer?.name ?? "someone"}</span>
            </span>
            <span className="font-medium">{formatDollars(e.amountCents)}</span>
          </div>
        ))}
      </div>

      <div className="mt-3 border-t border-neutral-200 pt-2 text-sm">
        <div className="flex justify-between">
          <span className="text-neutral-600">Total</span>
          <span className="font-semibold">{formatDollars(totalCents)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-neutral-600">Even split ({memberCount} people)</span>
          <span className="font-semibold">{formatDollars(fairShareCents)}</span>
        </div>
      </div>

      <div className="mt-3 space-y-1">
        {balances.map((b) => (
          <div key={b.userId} className="flex items-center justify-between text-sm">
            <span className="text-neutral-800">{b.name}</span>
            <span
              className={
                b.balanceCents > 0
                  ? "font-medium text-green-600"
                  : b.balanceCents < 0
                    ? "font-medium text-red-600"
                    : "font-medium text-neutral-500"
              }
            >
              {b.balanceCents > 0 && "+"}
              {formatDollars(b.balanceCents)}
            </span>
          </div>
        ))}
      </div>

      <div className="mt-4 space-y-2 border-t border-neutral-200 pt-3">
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="What did you pay for?"
          className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
        />
        <input
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="Amount ($)"
          inputMode="decimal"
          className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm"
        />
        <button
          onClick={handleAdd}
          disabled={submitting}
          className="w-full rounded-xl bg-blue-600 py-2 font-semibold text-white disabled:opacity-50"
        >
          {submitting ? "Adding…" : "Add expense"}
        </button>
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>
    </div>
  );
}
