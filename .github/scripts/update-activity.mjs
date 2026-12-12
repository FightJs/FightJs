import fs from 'node:fs/promises';
import path from 'node:path';

const USERNAME = 'FightJs';
const PROFILE_REPO = 'FightJs/FightJs';
const README_PATH = path.resolve(process.cwd(), 'README.md');
const START_MARKER = '<!-- RECENT-ACTIVITY:START -->';
const END_MARKER = '<!-- RECENT-ACTIVITY:END -->';
const MAX_ITEMS = 8;

function formatCST(dateInput) {
  const date = new Date(dateInput);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const hour = map.hour === '24' ? '00' : map.hour;
  return `${map.year}-${map.month}-${map.day} ${hour}:${map.minute}`;
}

function truncate(text, maxLen = 60) {
  const cleaned = String(text ?? '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1)}…`;
}

function isAutomatedProfileUpdate(event) {
  const actorLogin = event.actor?.login ?? '';
  if (actorLogin.includes('[bot]')) return true;

  if (event.repo?.name === PROFILE_REPO && event.type === 'PushEvent') {
    const commits = event.payload?.commits ?? [];
    if (commits.length === 0) {
      // GitHub Events API sometimes omits commits; still filter known bot/sync patterns if present
      return false;
    }
    const allAutomated = commits.every((c) => {
      const msg = (c.message ?? '').toLowerCase();
      const author = (c.author?.name ?? '').toLowerCase();
      return (
        msg.includes('[bot]') ||
        msg.includes('chore(profile): update') ||
        author.includes('github-actions[bot]')
      );
    });
    if (allAutomated) return true;
  }

  return false;
}

function formatEvent(event) {
  const repoName = event.repo?.name ?? '';
  const repoLink = `[${repoName}](https://github.com/${repoName})`;
  const timeStr = formatCST(event.created_at);
  const payload = event.payload ?? {};

  switch (event.type) {
    case 'PushEvent': {
      const commits = Array.isArray(payload.commits) ? payload.commits : [];
      const branch = (payload.ref ?? '').replace(/^refs\/heads\//, '') || 'main';
      const count = payload.size ?? commits.length;
      const latestMsg = commits.length > 0 ? commits[commits.length - 1].message : '';
      let desc;
      if (latestMsg) {
        const prefix = count > 1 ? `推送 ${count} 次提交：` : '推送提交：';
        desc = `${prefix}${truncate(latestMsg, 54)}`;
      } else if (count > 0) {
        desc = `向 \`${truncate(branch, 24)}\` 分支推送 ${count} 次提交`;
      } else {
        desc = `推送更新至 \`${truncate(branch, 28)}\` 分支`;
      }
      return { timeStr, tag: '`PUSH`', repoLink, desc };
    }
    case 'CreateEvent': {
      const refType = payload.ref_type ?? 'repository';
      const ref = payload.ref ? ` \`${truncate(payload.ref, 28)}\`` : '';
      const label =
        refType === 'repository'
          ? '创建新仓库'
          : refType === 'branch'
            ? `创建分支${ref}`
            : `创建标签${ref}`;
      return { timeStr, tag: '`NEW`', repoLink, desc: label };
    }
    case 'PullRequestEvent': {
      const action = payload.action ?? 'updated';
      const prNum = payload.number ? `#${payload.number} ` : '';
      const title = truncate(payload.pull_request?.title ?? '', 48);
      return {
        timeStr,
        tag: '`PR`',
        repoLink,
        desc: `${action} ${prNum}${title}`.trim(),
      };
    }
    case 'ReleaseEvent': {
      const tagName = payload.release?.tag_name ?? payload.release?.name ?? '';
      return {
        timeStr,
        tag: '`RELEASE`',
        repoLink,
        desc: `发布版本 ${truncate(tagName, 40)}`.trim(),
      };
    }
    case 'IssuesEvent': {
      const action = payload.action ?? 'updated';
      const issueNum = payload.issue?.number ? `#${payload.issue.number} ` : '';
      const title = truncate(payload.issue?.title ?? '', 48);
      return {
        timeStr,
        tag: '`ISSUE`',
        repoLink,
        desc: `${action} ${issueNum}${title}`.trim(),
      };
    }
    case 'WatchEvent': {
      return {
        timeStr,
        tag: '`STAR`',
        repoLink,
        desc: 'Star 了该仓库',
      };
    }
    default:
      return null;
  }
}

async function fetchPublicEvents() {
  const url = `https://api.github.com/users/${USERNAME}/events/public?per_page=40`;
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': `${USERNAME}-profile-updater`,
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  const res = await fetch(url, { headers });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub API error (${res.status}): ${body}`);
  }
  return res.json();
}

async function main() {
  const events = await fetchPublicEvents();
  const rows = [];

  for (const event of events) {
    if (isAutomatedProfileUpdate(event)) continue;
    const formatted = formatEvent(event);
    if (!formatted) continue;
    rows.push(formatted);
    if (rows.length >= MAX_ITEMS) break;
  }

  const syncedAt = formatCST(new Date());
  const lines = [];

  if (rows.length === 0) {
    lines.push('_暂无近期公开动态记录，敬请期待下一次提交。_');
  } else {
    lines.push('| 时间 (CST) | 类型 | 仓库 | 动态详情 |');
    lines.push('|:---|:---:|:---|:---|');
    for (const r of rows) {
      lines.push(`| \`${r.timeStr}\` | ${r.tag} | ${r.repoLink} | ${r.desc} |`);
    }
  }

  lines.push('');
  lines.push(`<sub>Last synced via GitHub Actions: ${syncedAt} CST</sub>`);

  const replacement = `${START_MARKER}\n${lines.join('\n')}\n${END_MARKER}`;
  const readme = await fs.readFile(README_PATH, 'utf8');

  const startIdx = readme.indexOf(START_MARKER);
  const endIdx = readme.indexOf(END_MARKER);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`Markers ${START_MARKER} / ${END_MARKER} not found in README.md`);
  }

  const updated =
    readme.slice(0, startIdx) + replacement + readme.slice(endIdx + END_MARKER.length);

  if (updated === readme) {
    console.log('README.md recent activity is already up to date.');
    return;
  }

  await fs.writeFile(README_PATH, updated, 'utf8');
  console.log(`Updated README.md with ${rows.length} recent activity items.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
