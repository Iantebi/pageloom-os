// The sign-up password rules, shown up front and checked in the form before anything is sent. They mirror the production Identity Platform
// password policy (min 12 characters, a lower-case letter, an upper-case letter and a digit); the server stays the authority.
export const PASSWORD_RULES = [
  { key: "len", test: pw => [...pw].length >= 12 },
  { key: "lower", test: pw => /\p{Ll}/u.test(pw) },
  { key: "upper", test: pw => /\p{Lu}/u.test(pw) },
  { key: "digit", test: pw => /\p{Nd}/u.test(pw) },
];
/** The keys of the rules this password does not meet (empty = acceptable). */
export const passwordProblems = pw => PASSWORD_RULES.filter(r => !r.test(String(pw ?? ""))).map(r => r.key);
