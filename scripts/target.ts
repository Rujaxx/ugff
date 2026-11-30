import { getConfig } from "@/lib/config";
import { createDb, type DbHandle } from "@/lib/db/client";

/** Connect to DATABASE_URL, or to TEST_DATABASE_URL when `--test` is passed. */
export function connectFromArgs(): DbHandle & { label: string } {
  const config = getConfig();
  const useTest = process.argv.includes("--test");
  const url = useTest ? config.TEST_DATABASE_URL : config.DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is not set");
  return { ...createDb(url), label: useTest ? "test" : "app" };
}

/** Run a script's main function: print errors without stack noise and set the exit code. */
export function runScript(main: () => Promise<number | void>): void {
  main().then(
    (code) => process.exit(code ?? 0),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    },
  );
}
