// Without this file the app is silently always-signed-out: Convex needs to be
// told which issuer to trust for the JWTs @convex-dev/auth mints.
const authConfig = {
  providers: [
    {
      domain: process.env.CONVEX_SITE_URL,
      applicationID: "convex",
    },
  ],
};

export default authConfig;
