// Putting a person's name into a PostgREST filter safely.
//
// A display name is free text. Pasted into a query as-is it can mean something
// else: % and _ are wildcards to like/ilike (so "Sam_Kid" also matched
// "Sam Kid", "SamXKid"...), and a comma, a dot, a parenthesis or a quote
// breaks an or=(...) list apart. These two helpers make a name mean only
// itself. restQuery.js (our server) reads them back the way PostgREST does.

// For like/ilike: the name as a pattern that matches only itself, with
// PostgreSQL's default LIKE escape, the backslash.
export const likeLiteral = (s) => String(s ?? '').replace(/[\\%_*]/g, '\\$&')

// For a value inside or=(...), in.(...) or cs.{...}: double-quoted, with " and
// \ escaped by a backslash.
export const quoted = (s) => `"${String(s ?? '').replace(/[\\"]/g, '\\$&')}"`
