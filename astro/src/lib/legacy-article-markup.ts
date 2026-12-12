// Preserve the first fragment target, including across posts on the same archive page.
export function legacyArticleMarkup(html: string, seen = new Set<string>()) {
  return html
    .replaceAll(
      '<img class="ajT" src="https://ssl.gstatic.com/ui/v1/icons/mail/images/cleardot.gif" />',
      '<img class="ajT" src="https://ssl.gstatic.com/ui/v1/icons/mail/images/cleardot.gif" alt="" />',
    )
    .replace(/<(span id="fbPhotoSnowliftCaption"|div id="tweet-text")(?=\s|>)/g, (tag) => {
      if (seen.has(tag)) return tag.split(' ')[0];
      seen.add(tag);
      return tag;
    });
}
