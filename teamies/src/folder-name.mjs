// A folder's name as Teamies may keep and show it. It is free text from
// somebody's computer, so: one line, nothing hidden, and not long. Teamies has
// the same rules, and test/folder-name-examples.json is the same there.
const NAME_MAX = 60;
/** Accents and the like that fit on any letter, which could pile up. */
const ON_ANY_LETTER = /((?:(?=\p{M})\p{Script=Inherited}){2})(?:(?=\p{M})\p{Script=Inherited})+/gu;

/** Cleaning it twice changes nothing. */
export function cleanName(raw) {
  const line = raw
    // What no screen shows, such as marks that turn the direction.
    .replace(/\p{Default_Ignorable_Code_Point}+/gu, "")
    .normalize("NFC")
    // U+2800 is a letter that looks like a gap.
    .replace(/[\p{C}\p{Z}\u2800]+/gu, " ")
    .replace(ON_ANY_LETTER, "$1")
    // Hindi needs three of its own marks on one letter, Burmese four.
    .replace(/(\p{M}{4})\p{M}+/gu, "$1")
    .replace(/^[\p{M} ]+/u, "")
    .trim();
  return [...line].slice(0, NAME_MAX).join("").trim() || "Folder";
}
