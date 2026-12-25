export type MoodId = "food" | "active" | "chaotic" | "productive" | "surprise";

export interface Mood {
  id: MoodId;
  emoji: string;
  label: string;
}

// Shared by the mood chip bar, the map filter, and the robots in convex/robots.ts
// so all three always agree on what a "mood" is.
export const MOODS: Mood[] = [
  { id: "food", emoji: "🍜", label: "food" },
  { id: "active", emoji: "🏀", label: "something active" },
  { id: "chaotic", emoji: "🎲", label: "chaotic" },
  { id: "productive", emoji: "📚", label: "productive" },
  { id: "surprise", emoji: "🎉", label: "surprise me" },
];

export function moodById(id: string): Mood | undefined {
  return MOODS.find((m) => m.id === id);
}
