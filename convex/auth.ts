import { Password } from "@convex-dev/auth/providers/Password";
import { convexAuth } from "@convex-dev/auth/server";

const ADJECTIVES = ["Midnight", "Sunny", "Quiet", "Chaotic", "Swift", "Cozy"];
const ANIMALS = ["Otter", "Falcon", "Panda", "Fox", "Heron", "Lynx"];

function randomName() {
  const a = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const b = ANIMALS[Math.floor(Math.random() * ANIMALS.length)];
  return `${a} ${b}`;
}

// Email + password rather than the passkey default: plan.md's M1 definition of
// done requires two concurrent browser sessions signed in as different people,
// which passkeys make awkward inside one browser profile.
//
// `profile` shapes the `users` row created on sign-up, so a brand-new account
// already has the about-me fields (plan.md section 2) the rest of the app
// reads. `idVerified` starts false — the ID check gates Public Notions.
export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [
    Password({
      profile(params) {
        const name = typeof params.name === "string" ? params.name.trim() : "";
        return {
          email: params.email as string,
          name: name || randomName(),
          blurb: "",
          avatarSeed: Math.random().toString(36).slice(2),
          idVerified: false,
        };
      },
    }),
  ],
});
