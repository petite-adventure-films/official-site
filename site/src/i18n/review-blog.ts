import { pageFor } from './page';
import type { Translation } from './routes';

// Only trusted, checked-in review copy. No CMS HTML is interpolated here.
export function reviewSamples(paths: ReadonlySet<string>): Translation[] {
  const film = pageFor('/en/', paths).link('/films/brian_and_co/', 'Brian &amp; Co.');
  return [
    {
      id: 15682,
      status: 'published',
      title:
        'Remembering Brian Haw during International Archives Week \u2014 a short film by Paul Wright',
      content: `<p>Brian Haw, the subject of my film <a href="${film.href}">${film.label}</a>, died on June 18, 2011. He was just 62.</p>
<p>&nbsp;</p>
<p>Today, on the anniversary of Brian's death and International Archives Week (which was from June 6 to 10 this year 💦), I'd like to introduce a tribute film to Brian, 'Brian (1949 - 2011)' (with Japanese subtitles, about 14 minutes), produced and released by Paul Wright, a former supporter of Brian, in September 2012.</p>
<p>&nbsp;</p>
<p><iframe title="Film by Paul Wright" src="https://player.vimeo.com/video/50026595?h=11edb75887" width="640" height="512" frameborder="0" allowfullscreen="allowfullscreen"></iframe></p>
<p>&nbsp;</p>
<p>I also introduced it on my old blog at the time of its release, so some of you may have already seen it.</p>
<p>&nbsp;</p>
<p>This film looks back on Brian's life from a different perspective than my 'Brian &amp; Co. Parliament Square SW1', and I appear in it for a brief moment (^^).</p>
<p>&nbsp;</p>
<p>Brian dedicated his life to anti-war and peace movements, wishing for a world without conflicts.</p>
<p>&nbsp;</p>
<p>I hope his wish will reach people now more than ever.</p>
<p>&nbsp;</p>
<p>＝＝＝</p>
<p>&nbsp;</p>
<p>The English-subtitled version is available here (the video content is the same).</p>
<p><iframe title="Film by Paul Wright" src="https://player.vimeo.com/video/49421458?h=c68d75dfc7" width="640" height="512" frameborder="0" allowfullscreen="allowfullscreen"></iframe></p>
`,
    },
    {
      id: 4260,
      status: 'published',
      title: "I'm starting a new blog!",
      content: `<p>Hello! Thank you for visiting the Petite Adventure Films website!</p>
<p>&nbsp;</p>
<p>This website was fully renewed by web designer Eunju Lee in February this year, and from today, I'm also starting a new blog!</p>
<p>&nbsp;</p>
<p>I’ll be sharing stories from behind the scenes as I edit my footage from India, updates on the film about Libertan that I’ll start editing this summer, and news of screenings and events. Stay tuned! ♪</p>
<p>&nbsp;</p>
<p>Thanks for coming along!</p>
<p>&nbsp;</p>
<p>Yumiko Hayakawa</p>
`,
    },
  ];
}
