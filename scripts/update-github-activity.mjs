import { writeFile } from 'node:fs/promises';

const username = 'serchiove';
const api = 'https://api.github.com';
const headers = { 'User-Agent': 'serchiove-profile-activity', Accept: 'application/vnd.github+json' };
if (process.env.GITHUB_TOKEN) headers.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;

async function request(url, options = {}) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(url + ': HTTP ' + response.status);
  return response;
}

async function json(path) {
  return (await request(api + path, { headers })).json();
}

const [user, events, calendarHtml] = await Promise.all([
  json('/users/' + username),
  json('/users/' + username + '/events/public?per_page=100'),
  request('https://github.com/users/' + username + '/contributions').then(r => r.text()),
]);

const repos = [];
for (let page = 1; ; page++) {
  const batch = await json('/users/' + username + '/repos?per_page=100&page=' + page);
  repos.push(...batch);
  if (batch.length < 100) break;
}

const countMatch = calendarHtml.match(/id="js-contribution-activity-description"[^>]*>\s*([\d,]+)\s+contributions?\s+in the last year/);
const days = [...calendarHtml.matchAll(/<td\b[^>]*\bdata-date="(\d{4}-\d{2}-\d{2})"[^>]*\bdata-level="([0-4])"[^>]*>/g)]
  .map(([, date, level]) => ({ date, level: Number(level) }));
if (!countMatch || days.length < 350) throw new Error('Could not read public contribution calendar.');

const codeRepos = repos.filter(repo => !repo.fork && repo.name !== username);
const languageMaps = await Promise.all(codeRepos.map(repo => json('/repos/' + repo.full_name + '/languages')));
const languageTotals = {};
for (const map of languageMaps) {
  for (const [language, bytes] of Object.entries(map)) {
    languageTotals[language] = (languageTotals[language] ?? 0) + bytes;
  }
}
const sortedLanguages = Object.entries(languageTotals).sort((a, b) => b[1] - a[1]);
const totalBytes = sortedLanguages.reduce((sum, [, bytes]) => sum + bytes, 0);
const languages = sortedLanguages.slice(0, 5).map(([name, bytes]) => ({
  name, share: totalBytes ? 100 * bytes / totalBytes : 0,
}));

const eventLabels = {
  PushEvent: 'Pushed code', PullRequestEvent: 'Pull request', IssuesEvent: 'Issue',
  CreateEvent: 'Created ref', ReleaseEvent: 'Published release', PullRequestReviewEvent: 'Reviewed PR',
  IssueCommentEvent: 'Commented on issue', ForkEvent: 'Forked repository',
};
const recent = [];
const seen = new Set();
for (const event of events.sort((a, b) => b.created_at.localeCompare(a.created_at))) {
  if (event.repo.name === username + '/' + username || !eventLabels[event.type]) continue;
  const key = event.repo.name + ':' + event.type;
  if (seen.has(key)) continue;
  seen.add(key);
  recent.push({ label: eventLabels[event.type], repo: event.repo.name, date: event.created_at.slice(0, 10) });
  if (recent.length === 3) break;
}

const ink = '#161616';
const blue = '#1635ff';
const cream = '#faf7ee';
const shades = ['#e4e1d9', '#bfcaff', '#8598ff', '#4864ff', blue];
const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const txt = (x, y, text, size = 20, extra = '') => '<text x="' + x + '" y="' + y + '" font-size="' + size + '" ' + extra + '>' + esc(text) + '</text>';
const rule = (x1, y1, x2, y2) => '<path d="M' + x1 + ' ' + y1 + 'H' + x2 + '" stroke="' + ink + '" stroke-opacity=".22"/>';
const pieces = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="710" viewBox="0 0 1200 710">',
  '<rect width="1200" height="710" rx="8" fill="' + cream + '"/>',
  '<g font-family="Arial,sans-serif" fill="' + ink + '">',
  txt(40, 40, 'PUBLIC GITHUB PROFILE', 16, 'font-weight="700" letter-spacing="2" fill="' + blue + '"'),
  txt(40, 108, countMatch[1], 63, 'font-weight="700"'),
  txt(40, 136, 'Contributions · last year', 21),
  txt(460, 108, user.public_repos, 63, 'font-weight="700"'),
  txt(460, 136, 'Public repositories', 21),
  txt(855, 108, user.followers, 63, 'font-weight="700"'),
  txt(855, 136, 'Followers', 21),
  rule(40, 158, 1160, 158),
  txt(40, 191, 'Contribution calendar', 26, 'font-family="Georgia,serif" font-weight="700"'),
];

const firstDay = new Date(days[0].date + 'T00:00:00Z').getTime();
const weekOffset = new Date(firstDay).getUTCDay();
for (const day of days) {
  const date = new Date(day.date + 'T00:00:00Z');
  const dayIndex = Math.round((date.getTime() - firstDay) / 86400000) + weekOffset;
  const x = 40 + Math.floor(dayIndex / 7) * 20;
  const y = 229 + date.getUTCDay() * 20;
  pieces.push('<rect x="' + x + '" y="' + y + '" width="16" height="16" rx="3" fill="' + shades[day.level] + '"><title>' + day.date + ' · intensity ' + day.level + '/4</title></rect>');
  if (date.getUTCDate() <= 7 && date.getUTCDay() === 0) pieces.push(txt(x, 218, date.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }), 14));
}
pieces.push(txt(855, 388, 'Less', 14));
shades.forEach((shade, index) => pieces.push('<rect x="' + (895 + index * 20) + '" y="375" width="15" height="15" rx="2" fill="' + shade + '"/>'));
pieces.push(txt(1005, 388, 'More', 14), rule(40, 408, 1160, 408));
pieces.push(txt(40, 448, 'Top languages', 31, 'font-family="Georgia,serif" font-weight="700"'));
pieces.push(txt(40, 473, 'Share of code bytes in owned public repositories', 15));
languages.forEach((language, index) => {
  const y = 500 + 30 * index;
  pieces.push(txt(40, y + 15, language.name, 17, 'font-weight="700"'));
  pieces.push('<rect x="175" y="' + y + '" width="280" height="17" rx="3" fill="#e4e1d9"/>');
  pieces.push('<rect x="175" y="' + y + '" width="' + (280 * language.share / 100).toFixed(2) + '" height="17" rx="3" fill="' + blue + '"/>');
  pieces.push(txt(465, y + 15, language.share.toFixed(1) + '%', 16));
});
pieces.push('<path d="M575 434V655" stroke="' + ink + '" stroke-opacity=".22"/>');
pieces.push(txt(605, 448, 'Recent public activity', 31, 'font-family="Georgia,serif" font-weight="700"'));
pieces.push(txt(605, 473, 'Selected recent events · excludes profile updates', 15));
if (!recent.length) pieces.push(txt(605, 518, 'No recent public events available.', 18));
recent.forEach((event, index) => {
  const y = 506 + 52 * index;
  const repo = event.repo.length > 43 ? event.repo.slice(0, 40) + '…' : event.repo;
  pieces.push('<circle cx="611" cy="' + (y - 6) + '" r="4" fill="' + blue + '"/>');
  pieces.push(txt(625, y, event.label + ' · ' + event.date, 17, 'font-weight="700"'));
  pieces.push(txt(625, y + 20, repo, 15));
});
pieces.push(rule(40, 665, 1160, 665), txt(40, 690, 'Updated ' + new Date().toISOString().slice(0, 10) + ' UTC · Source: public GitHub data', 15), '</g></svg>');
await writeFile(new URL('../assets/editorial/github-activity.svg', import.meta.url), pieces.join('\n') + '\n');
console.log('Generated public activity card:', countMatch[1], 'contributions;', repos.length, 'public repositories.');
