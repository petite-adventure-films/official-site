import { ja } from './ja';
import { en } from './en';
import { languageLinks, pairFor } from './routes';

export function pageFor(pathname: string, paths: ReadonlySet<string>) {
  const { english, pair, target, currentPath } = languageLinks(pathname, paths);
  const t = english ? en : ja;
  const external = !paths.has('/');
  const languageSwitch = {
    label: external || pair ? t.switchLanguage : t.switchHome,
    attrs: external
      ? {
          href: 'https://en.petiteadventurefilms.com/',
          target: '_blank',
          rel: 'noopener noreferrer',
        }
      : { href: target },
  };

  // Input paths are canonical Japanese paths, regardless of the page being rendered.
  function link(path: string, label: string) {
    const translated = english && pairFor(path, paths);
    return {
      href: translated ? translated.en : path,
      label: english && !translated ? label + t.originalSuffix : label,
    };
  }
  const nav = (key: keyof typeof ja.navigation) =>
    link(key ? '/' + key + '/' : '/', t.navigation[key]);
  return { t, currentPath, pair, languageSwitch, link, nav, preview: english && !external };
}
