/**
 * Shared client-side book search matcher supporting:
 * - Book title, subtitle, author name
 * - Book initials (e.g. "ah" -> "Atomic Habits") & author initials
 * - Keywords in description, category/genre, tags, language, ISBN
 */
function getInitials(text = '') {
  return (
    String(text)
      .match(/[A-Za-z0-9]+/g)
      ?.map((word) => word[0].toLowerCase())
      .join('') || ''
  );
}

export function matchesBookSearch(book, rawQuery) {
  const query = String(rawQuery || '').trim().toLowerCase();
  if (!query) return true;

  const haystack = [
    book.title,
    book.subtitle,
    book.author,
    book.genre,
    book.category_name,
    book.description,
    book.synopsis,
    book.language,
    book.isbn,
    Array.isArray(book.tags) ? book.tags.join(' ') : '',
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const tokens = query.split(/\s+/).filter(Boolean);
  if (tokens.length > 0 && tokens.every((token) => haystack.includes(token))) {
    return true;
  }

  const compactQuery = query.replace(/[^a-z0-9]/g, '');
  if (compactQuery) {
    const titleInitials = getInitials(book.title);
    const authorInitials = getInitials(book.author);
    if (titleInitials.startsWith(compactQuery) || titleInitials.includes(compactQuery)) {
      return true;
    }
    if (authorInitials.startsWith(compactQuery)) {
      return true;
    }
  }

  return false;
}
