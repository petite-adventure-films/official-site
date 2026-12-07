export function publicationDate() {
  const date = process.env.PAF_PUBLICATION_DATE;
  return date ? new Date(`${date}T12:00:00+09:00`) : new Date();
}

const japanesePublicationDate = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric',
});

export function publicationDateLabel(value: string) {
  if (!value.includes('T')) return value;
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) ? japanesePublicationDate.format(date) : value;
}
