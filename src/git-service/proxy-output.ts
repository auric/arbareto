// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (c) 2026 Ihor Lifanov

// 001 contract §7 "URL user information": Git and curl print a proxy value without `://`, so the URL rule cannot find it. This module replaces the exact values.
// The values stay in memory for the service session. A value that the user removed can still stand in the output of a Git process that runs.

import { proxyHasUserInfo, proxyUserInfo, redactProxy } from "../contracts/user-info";

// curl cuts an error text after 255 bytes (`CURL_ERROR_SIZE`), and Git after 4,095 (usage.c `vfreportf`). 64 UTF-16 units of a longer value always fit in front of the curl cut.
const CUT_UNITS = 64;
// Only marks and `:`, so the user name and the password are empty. Such a text, for example `@`, holds no secret and stands in much other output.
const EMPTY_USER_INFO = /^(?:[@:]|%(?:25)*(?:40|3a))*$/i;

// Each value adds up to 9 forms, and each output searches every form. Above the cap, the service hides the complete output.
const PROXY_VALUES = 64;

// `forms`: the printed text and its replacement, longest first, so no form hides only a part of a longer one.
interface Noted {
  seen: Set<string>;
  forms: [string, string][];
  full: boolean;
}
const noted = (): Noted => ({ seen: new Set(), forms: [], full: false });
// The values of the environment and of the system, global, and command scopes. They count for each repository.
const session = noted();
// The local and worktree values, by `repositoryId`. A repository must not change the output of another one.
const repositories = new Map<string, Noted>();
// Each released `repositoryId`. A registration never issues one again (001 contract §6). Its later output is hidden completely, because its values are gone.
const released = new Set<string>();
const HIDDEN: Noted = { ...noted(), full: true };

// The values of one owner. A process output holds this object from its start, so a release takes no value away from the last output.
export function proxyValues(owner: string | null): Noted {
  if (owner === null) return session;
  if (released.has(owner)) return HIDDEN;
  let own = repositories.get(owner);
  if (own === undefined) repositories.set(owner, (own = noted()));
  return own;
}
export function releaseProxies(owner: string): void {
  repositories.delete(owner);
  released.add(owner);
}
const longestFirst = (forms: Iterable<[string, string]>) => [...forms].sort(([a], [b]) => b.length - a.length);

// url.c `url_decode_internal`: `%00` stays.
const percentDecode = (text: string): string => text.replace(/(?:%(?!00)[\da-f]{2})+/gi, (run) => Buffer.from(run.replaceAll("%", ""), "hex").toString("utf8"));
// url.c `url_decode_mem`: the text before the first `:` stays encoded.
function decodeMem(text: string): string {
  const colon = Math.max(0, text.indexOf(":"));
  return text.slice(0, colon) + percentDecode(text.slice(colon));
}

function noteProxy(value: string | null | undefined, owner: string | null): void {
  if (value === null || value === undefined || !proxyHasUserInfo(value)) return;
  const own = proxyValues(owner);
  if (own.full || own.seen.has(value)) return;
  if (own.seen.size === PROXY_VALUES) {
    own.full = true;
    return;
  }
  own.seen.add(value);
  // http.c `get_curl_handle` and credential.c `credential_from_url_1`: Git prints the value, or gives curl the decoded host. The host starts after the first `@` in front of the first `/`, `?`, or `#`.
  const rest = value.slice(value.indexOf("://") < 0 ? 0 : value.indexOf("://") + 3);
  const authority = /^[^/?#]*/.exec(rest)![0];
  const texts = [value, rest, authority.slice(authority.indexOf("@") + 1)].flatMap((text) => [text, percentDecode(text), decodeMem(text)]);
  // usage.c `vfreportf`: a control character other than TAB and LF prints as `?`.
  const all = new Map(own.forms);
  for (const text of texts.map((t) => t.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "?"))) {
    const found = proxyUserInfo(text);
    if (found !== null && !EMPTY_USER_INFO.test(text.slice(found.start, found.end))) all.set(text, redactProxy(text));
  }
  own.forms = longestFirst(all);
}

// git-config(1): `http.proxy`, `http.<url>.proxy`, and `remote.<name>.proxy`. `key` is the key as Git prints it.
// `owner`: the `repositoryId` of a repository value. Null: a value of the session.
export function noteProxySetting(key: string, value: string | null, owner: string | null): void {
  if (/^(?:http\.(?:.*\.)?|remote\..*\.)proxy$/s.test(key)) noteProxy(value, owner);
}

// http.c `get_curl_handle` and curl read these variables, in both cases.
export function noteProxyEnvironment(environment: Readonly<Record<string, string | undefined>>): void {
  for (const [name, value] of Object.entries(environment)) if (/^(?:https?|all)_proxy$/i.test(name)) noteProxy(value, null);
}

// `cut`: bytes before `text` are gone. Then a value with a line feed can have lost its start, and no whole line shows that.
export function hideProxies(text: string, own: Noted, cut = false): string {
  if (text !== "" && (session.full || own.full)) return "<redacted>";
  const forms = own.forms.length === 0 ? session.forms : longestFirst(new Map([...session.forms, ...own.forms]));
  if (cut && forms.some(([form]) => form.includes("\n"))) return "";
  let out = text;
  for (const [form, shown] of forms) out = out.replaceAll(form, () => shown);
  for (const [form] of forms) {
    if (form.length <= CUT_UNITS) break;
    const head = form.slice(0, CUT_UNITS);
    const same = forms.filter(([other]) => other.startsWith(head));
    for (let at = out.indexOf(head); at >= 0; at = out.indexOf(head, at + 1)) {
      const lengths = same.map(([other]) => {
        let n = CUT_UNITS;
        while (n < other.length && out[at + n] === other[n]) n++;
        return n;
      });
      out = `${out.slice(0, at)}<redacted>${out.slice(at + Math.max(...lengths))}`;
    }
  }
  return out;
}
