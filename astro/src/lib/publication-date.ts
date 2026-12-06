export function publicationDate() {
  const date = process.env.PAF_PUBLICATION_DATE;
  return date ? new Date(`${date}T12:00:00+09:00`) : new Date();
}
