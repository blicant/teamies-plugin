// One way to write a repository, from any address git may have for it, and
// the code that stands for one place. Teamies has the same rules;
// test/repository-examples.json is the same there.
import { createHmac } from "node:crypto";

/**
 * The only form in which a window is ever said (place.mjs). `~` at its end:
 * there is a remote, too, that only the person's own ssh settings know.
 */
export const WINDOW = /^[\w-]{16}(?:\.[\w-]{12}){0,5}~?$/;
/** host/owner/name in plain characters: the AI reads it, and then a person. */
const NAME =
  /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?:\/(?!\.{1,2}(?:\/|$))[a-z0-9_.][a-z0-9_.-]*){2,}$/;
export const isName = (text) => typeof text === "string" && text.length <= 190 && NAME.test(text);

const URL_FORM =
  /^(?:https?|ssh|git|git\+ssh|ssh\+git):\/\/(?:[^/]*@)?([^/:@]+)(?::\d*)?\/(.+)$/i;
/** `git@host:owner/name`. One letter before the colon is a Windows drive. */
const SSH_FORM = /^(?:[^/@:\s]+@)?([^/@:\s]{2,}):(?!:|\/\/)(.+)$/;

/** The same place under another name. */
const HOSTS = {
  "www.github.com": "github.com",
  "ssh.github.com": "github.com",
  "www.gitlab.com": "gitlab.com",
  "altssh.gitlab.com": "gitlab.com",
  "altssh.bitbucket.org": "bitbucket.org",
  "ssh.dev.azure.com": "dev.azure.com",
};
const HOST = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const PART = /^(?!\.{1,2}$)[^\s\\:@]+$/;
const isPublicHost = (host) =>
  /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) ||
  /\.(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(host);

const parts = (address) => {
  const text = address.trim();
  const [, host, place] = URL_FORM.exec(text) ?? SSH_FORM.exec(text) ?? [];
  const name = host?.toLowerCase();
  return name ? { host: Object.hasOwn(HOSTS, name) ? HOSTS[name] : name, place } : null;
};

/** Always owner/name: what follows is one of its pages. */
const TWO_PARTS = new Set(["github.com", "bitbucket.org"]);
/** The first part of pages that belong to nobody: the servers keep them. */
const NO_OWNER = new Map([
  ["github.com", new Set([
    "about", "apps", "codespaces", "collections", "enterprise", "explore", "features", "issues", "login",
    "marketplace", "notifications", "organizations", "orgs", "pricing", "pulls", "search", "settings",
    "sponsors", "stars", "topics", "trending", "users",
  ])],
  ["gitlab.com", new Set([
    "-", "admin", "api", "dashboard", "explore", "groups", "help", "profile", "projects", "search", "users",
  ])],
]);
/** Older GitLab links have no /-/ before these, and no project is called so. */
const GITLAB_PAGES = new Set(["blame", "blob", "commits", "issues", "merge_requests", "raw", "tree", "wikis"]);

/** Who can own something on GitHub; a managed account has an underscore. */
const GITHUB_OWNER = /^[a-z0-9_-]+$/;

/** Without the page a web link shows, or null: no repository's link. */
function withoutPage(host, names) {
  if (host === "github.com" && !GITHUB_OWNER.test(names[0])) return null;
  if (NO_OWNER.get(host)?.has(names[0])) return null;
  if (TWO_PARTS.has(host)) return names.length < 2 ? null : names.slice(0, 2);
  const old = host === "gitlab.com" ? names.findIndex((name, i) => i >= 2 && GITLAB_PAGES.has(name)) : -1;
  const ends = [names.indexOf("-"), old].filter((at) => at > 0);
  const own = ends.length ? names.slice(0, Math.min(...ends)) : names;
  return host === "gitlab.com" && own.length < 2 ? null : own;
}

/**
 * One way to write a repository: host/owner/name in lower case, without .git,
 * port, page or sign-in details. Null: none on a server, such as a folder. Teamies
 * has the same rules; test/repository-examples.json is the same there.
 */
export function repositoryName(address) {
  const { host, place } = parts(address) ?? {};
  if (!host || !HOST.test(host) || !isPublicHost(host)) return null;
  const written = place
    .toLowerCase()
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "")
    .split("/")
    .filter(Boolean);
  if (host === "dev.azure.com") {
    if (written[0] === "v3") written.shift();
    if (written.at(-2) === "_git") written.splice(-2, 1);
  }
  const names = withoutPage(host, written);
  if (!names?.length) return null;
  names.push(names.pop().replace(/\.git$/, ""));
  if (!names.every((name) => PART.test(name))) return null;
  return [host, ...names].join("/");
}

/**
 * A name from the person's own ssh or git settings ("github.com-work", "gh:").
 * Only those programs know which server it is, so nothing can be said.
 */
export function isNickname(address) {
  const host = parts(address)?.host;
  return Boolean(host) && HOST.test(host) && !isPublicHost(host);
}

/** What the salt and the name of one place make: the same in Teamies. */
export const markOf = (salt, name) =>
  createHmac("sha256", salt).update(name).digest("base64url").slice(0, 12);
