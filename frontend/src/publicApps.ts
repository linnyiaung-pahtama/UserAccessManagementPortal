import { useEffect, useState } from "react";
import { api, type SignInTile } from "./api";

// The application names shown on the sign-in pages (floating tiles, rotating text): the ones an admin chose on
// Applications > Sign-in page, in their order, active ones only. Fetched on each visit and shared between the
// tiles and the rotating text.
let cache: string[] | null = null;
let pending: Promise<string[]> | null = null;

function load(): Promise<string[]> {
  pending ??= api
    .get<SignInTile[]>("/api/sign-in-tiles")
    .then((list) => (cache = list.map((s) => s.name)))
    .catch(() => (cache = []))
    .finally(() => (pending = null));
  return pending;
}

/** Names of the applications chosen for the sign-in page; null while loading. */
export function usePublicAppNames(): string[] | null {
  const [names, setNames] = useState<string[] | null>(cache);
  useEffect(() => {
    let live = true;
    load().then((n) => live && setNames(n));
    return () => { live = false; };
  }, []);
  return names;
}
