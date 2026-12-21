/**
 * Scripts that wipe data or set known passwords must be opted into explicitly:
 *   ALLOW_UNSAFE_DEV_SCRIPT=1 npx tsx scripts/<name>.ts
 * They always refuse to run with NODE_ENV=production.
 */
export function requireUnsafeOptIn(scriptName: string): void {
  if (process.env.NODE_ENV === "production") {
    console.error(`[${scriptName}] refused: NODE_ENV=production`);
    process.exit(1);
  }
  if (process.env.ALLOW_UNSAFE_DEV_SCRIPT !== "1") {
    console.error(
      `[${scriptName}] refused: this script changes data or passwords. ` +
        "Set ALLOW_UNSAFE_DEV_SCRIPT=1 and make sure DATABASE_URL points at a development database.",
    );
    process.exit(1);
  }
}
