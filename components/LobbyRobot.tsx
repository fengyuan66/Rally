"use client";

/**
 * Turns the robot's suggestion on when the Lobby is quiet. While it is false
 * nothing shows, so J6 only has to edit this file.
 */
export const READY: boolean = false;

export interface LobbyRobotProps {
  /** Around where to look. The middle of the search, not anybody else's position. */
  location: { lat: number; lng: number };
  radiusMeters: number;
  /** The viewer's hand is up, so they are queueing rather than only looking. */
  handUp: boolean;
}

// Placeholder: what a lobby robot suggests when nobody is around, such as asking
// friends who like the same thing.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function LobbyRobot(props: LobbyRobotProps) {
  return null;
}
