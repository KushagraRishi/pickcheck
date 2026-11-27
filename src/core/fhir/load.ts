// Loads a FHIR Bundle from a server address. The fetch function is passed in,
// so tests can run without a network.

import type { Catalog } from "../catalog";
import { parseBundle, type ParseOptions } from "./parse";
import type { ParseResult } from "./types";

export type FetchLike = (url: string, init?: { headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

/** Checks that the text is an http or https address. */
export function checkUrl(input: string): { ok: true; url: string } | { ok: false; error: string } {
  const text = input.trim();
  if (!text) return { ok: false, error: "Type the address of a FHIR server." };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, error: "This is not a web address. It should start with https://" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, error: "Only http and https addresses can be loaded." };
  }
  if (url.username || url.password) return { ok: false, error: "Do not put a user name or password in the address." };
  return { ok: true, url: url.toString() };
}

export async function loadBundleFromUrl(input: string, catalog: Catalog, fetchFn: FetchLike, options: ParseOptions = {}): Promise<ParseResult> {
  const checked = checkUrl(input);
  if (!checked.ok) return { ok: false, errors: [checked.error] };
  let res: Awaited<ReturnType<FetchLike>>;
  try {
    res = await fetchFn(checked.url, { headers: { Accept: "application/fhir+json, application/json" } });
  } catch {
    return { ok: false, errors: ["Could not reach the server. It may be down, or it may not allow requests from this page."] };
  }
  let body = "";
  try {
    body = await res.text();
  } catch {
    return { ok: false, errors: ["The server sent an answer that could not be read."] };
  }
  if (!res.ok) {
    // A FHIR server explains an error with an OperationOutcome. Show it if there is one.
    const parsed = body.trim().startsWith("{") ? parseBundle(body, catalog, options) : null;
    if (parsed && !parsed.ok && parsed.errors[0]?.startsWith("The server answered")) return parsed;
    return { ok: false, errors: [`The server answered with status ${res.status}.`] };
  }
  return parseBundle(body, catalog, options);
}
