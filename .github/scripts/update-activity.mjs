import fs from 'node:fs/promises';
import path from 'node:path';

const USERNAME = 'FightJs';
const PROFILE_REPO = 'FightJs/FightJs';
const README_PATH = path.resolve(process.cwd(), 'README.md');
const START_MARKER = '<!-- RECENT-ACTIVITY:START -->';
const END_MARKER = '<!-- RECENT-ACTIVITY:END -->';
const MAX_ITEMS = 8;
const MAX_COMPARE_CALLS = 10;
const MAX_ISSUE_ROWS = 1;

function formatCompactCST(dateInput) {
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
  return {
    full: `${map.year}-${map.month}-${map.day} ${hour}:${map.minute}`,
    short: `${map.month}-${map.day} ${hour}:${map.minute}`,
  };
}

function truncate(text, maxLen = 32) {
  const cleaned = String(text ?? '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1)}…`;
}

function formatRepoLink(repoName) {
  const display = repoName.startsWith(`${USERNAME}/`)
    ? repoName.slice(USERNAME.length + 1)
    : repoName;
  return `[${display}](https://github.com/${repoName})`;
}

function authHeaders() {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': `${USERNAME}-profile-updater`,
  };
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function isAutomatedProfileUpdate(event) {
  const actorLogin = event.actor?.login ?? '';
  if (actorLogin.includes('[bot]')) return true;

  if (event.repo?.name === PROFILE_REPO && event.type === 'PushEvent') {
    const commits = event.payload?.commits ?? [];
    if (commits.length > 0) {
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
  }
  return false;
}

async function fetchCompareCommits(repoName, before, head) {
  if (!repoName || !before || !head || /^0+$/.test(before)) return null;
  const url = `https://api.github.com/repos/${repoName}/compare/${before}...${head}`;
  try {
    const res = await fetch(url, { headers: authHeaders() });
    if (!res.ok) return null;
    const data = await res.json();
    const commits = Array.isArray(data.commits) ? data.commits : [];
    const latest = commits.length > 0 ? commits[commits.length - 1].commit?.message ?? '' : '';
    return {
      count: data.total_commits ?? commits.length,
      latestMsg: latest.split('\n')[0].trim(),
    };
  } catch {
    return null;
  }
}

async function fetchPublicEvents() {
  const url = `https://api.github.com/users/${USERNAME}/events/public?per_page=100`;
  const res = await fetch(url, { headers: authHeaders() });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub API error (${res.status}): ${body}`);
  }
  return res.json();
}

function collapseConsecutiveEvents(events) {
  const collapsibleTypes = new Set(['IssuesEvent', 'PullRequestReviewEvent', 'CreateEvent']);
  const grouped = [];

  for (const ev of events) {
    if (collapsibleTypes.has(ev.type)) {
      const prev = grouped[grouped.length - 1];
      if (prev && prev._groupType === ev.type && prev.repoName === ev.repo?.name) {
        prev.items.push(ev);
        continue;
      }
      grouped.push({
        _groupType: ev.type,
        repoName: ev.repo?.name ?? '',
        created_at: ev.created_at,
        items: [ev],
      });
    } else {
      grouped.push(ev);
    }
  }
  return grouped;
}

async function formatEntry(entry, compareBudget) {
  if (entry._groupType === 'IssuesEvent') {
    const repoLink = formatRepoLink(entry.repoName);
    const timeStr = formatCompactCST(entry.created_at).short;
    const count = entry.items.length;
    if (count === 1) {
      const p = entry.items[0].payload ?? {};
      const num = p.issue?.number ? `#${p.issue.number} ` : '';
      const title = truncate(p.issue?.title ?? '', 24);
      return { timeStr, tag: '`ISSUE`', repoLink, desc: truncate(`${num}${title}`, 32), kind: 'issue' };
    }
    const nums = entry.items
      .map((i) => i.payload?.issue?.number)
      .filter((n) => typeof n === 'number');
    const range = nums.length ? ` (#${Math.min(...nums)}–#${Math.max(...nums)})` : '';
    return {
      timeStr,
      tag: '`ISSUE`',
      repoLink,
      desc: truncate(`提交 ${count} 条 Issue${range}`, 32),
      kind: 'issue',
    };
  }

  if (entry._groupType === 'PullRequestReviewEvent') {
    const repoLink = formatRepoLink(entry.repoName);
    const timeStr = formatCompactCST(entry.created_at).short;
    const nums = [...new Set(
      entry.items
        .map((i) => i.payload?.pull_request?.number)
        .filter((n) => typeof n === 'number')
    )];
    if (nums.length <= 1) {
      const p = entry.items[0].payload ?? {};
      const prNum = nums.length === 1 ? `#${nums[0]}` : 'PR';
      const title = p.pull_request?.title ?? '';
      return {
        timeStr,
        tag: '`REVIEW`',
        repoLink,
        desc: truncate(`Reviewed ${prNum} ${title}`, 32),
        kind: 'review',
      };
    }
    return {
      timeStr,
      tag: '`REVIEW`',
      repoLink,
      desc: truncate(`Review ${nums.length} 个 PR (#${Math.min(...nums)}–#${Math.max(...nums)})`, 32),
      kind: 'review',
    };
  }

  if (entry._groupType === 'CreateEvent') {
    const repoLink = formatRepoLink(entry.repoName);
    const timeStr = formatCompactCST(entry.created_at).short;
    const refTypes = entry.items.map((i) => i.payload?.ref_type);
    const desc = refTypes.includes('repository') ? '初始化并创建仓库' : `创建分支 ${entry.items[0].payload?.ref ?? 'main'}`;
    return { timeStr, tag: '`NEW`', repoLink, desc: truncate(desc, 32), kind: 'new' };
  }

  const repoName = entry.repo?.name ?? '';
  const repoLink = formatRepoLink(repoName);
  const timeStr = formatCompactCST(entry.created_at).short;
  const payload = entry.payload ?? {};

  switch (entry.type) {
    case 'PushEvent': {
      const commits = Array.isArray(payload.commits) ? payload.commits : [];
      const branch = (payload.ref ?? '').replace(/^refs\/heads\//, '') || 'main';
      let count = payload.size ?? commits.length;
      let latestMsg = commits.length > 0 ? commits[commits.length - 1].message.split('\n')[0] : '';

      if (!latestMsg && payload.before && payload.head && compareBudget.remaining > 0) {
        compareBudget.remaining -= 1;
        const compared = await fetchCompareCommits(repoName, payload.before, payload.head);
        if (compared) {
          if (compared.count > 0) count = compared.count;
          if (compared.latestMsg) latestMsg = compared.latestMsg;
        }
      }

      if (
        latestMsg &&
        (latestMsg.toLowerCase().includes('[bot]') ||
          latestMsg.toLowerCase().includes('chore(profile): update'))
      ) {
        return null;
      }

      let desc;
      if (latestMsg) {
        desc = count > 1 ? `${count} commits: ${latestMsg}` : latestMsg;
      } else if (count > 0) {
        desc = `推送 ${count} 次提交至 ${branch}`;
      } else {
        desc = `更新 ${branch} 分支`;
      }
      return { timeStr, tag: '`PUSH`', repoLink, desc: truncate(desc, 32), kind: 'push' };
    }
    case 'PullRequestEvent': {
      const action = payload.action ?? 'updated';
      const prNum = payload.number ? `#${payload.number} ` : '';
      const title = payload.pull_request?.title ?? '';
      return {
        timeStr,
        tag: '`PR`',
        repoLink,
        desc: truncate(`${action} ${prNum}${title}`, 32),
        kind: 'pr',
      };
    }
    case 'ReleaseEvent': {
      const tagName = payload.release?.tag_name ?? payload.release?.name ?? '';
      return {
        timeStr,
        tag: '`RELEASE`',
        repoLink,
        desc: truncate(`发布 ${tagName}`, 32),
        kind: 'release',
      };
    }
    default:
      return null;
  }
}

function extractExistingTableBlock(readme, startIdx, endIdx) {
  const inner = readme.slice(startIdx + START_MARKER.length, endIdx);
  return inner
    .split('\n')
    .filter((line) => !line.includes('Last synced via GitHub Actions:'))
    .join('\n')
    .trim();
}

async function main() {
  const rawEvents = await fetchPublicEvents();
  const filtered = rawEvents.filter((e) => !isAutomatedProfileUpdate(e));
  const grouped = collapseConsecutiveEvents(filtered);

  const compareBudget = { remaining: MAX_COMPARE_CALLS };
  const buckets = { push: [], review: [], pr: [], new: [], release: [], issue: [] };

  for (const entry of grouped) {
    const formatted = await formatEntry(entry, compareBudget);
    if (!formatted) continue;
    const ts = new Date(entry.created_at).getTime();
    buckets[formatted.kind].push({ ...formatted, ts });
    // Stop early once we have plenty of pushes and other events
    if (buckets.push.length >= 5 && buckets.review.length >= 1 && buckets.issue.length >= 1) {
      break;
    }
  }

  // Compose balanced feed: prioritize real code pushes, plus latest review/PR/new/issue
  const selected = [
    ...buckets.push.slice(0, 4),
    ...buckets.pr.slice(0, 2),
    ...buckets.review.slice(0, 1),
    ...buckets.new.slice(0, 2),
    ...buckets.release.slice(0, 1),
    ...buckets.issue.slice(0, MAX_ISSUE_ROWS),
  ]
    .sort((a, b) => b.ts - a.ts)
    .slice(0, MAX_ITEMS);

  const tableLines = [];
  if (selected.length === 0) {
    tableLines.push('_暂无近期公开动态记录，敬请期待下一次提交。_');
  } else {
    tableLines.push('| 时间 | 类型 | 仓库 | 动态 |');
    tableLines.push('|:---|:---:|:---|:---|');
    for (const r of selected) {
      tableLines.push(`| \`${r.timeStr}\` | ${r.tag} | ${r.repoLink} | ${r.desc} |`);
    }
  }

  const newTableBlock = tableLines.join('\n').trim();
  const readme = await fs.readFile(README_PATH, 'utf8');
  const startIdx = readme.indexOf(START_MARKER);
  const endIdx = readme.indexOf(END_MARKER);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`Markers ${START_MARKER} / ${END_MARKER} not found in README.md`);
  }

  const existingTableBlock = extractExistingTableBlock(readme, startIdx, endIdx);
  if (existingTableBlock === newTableBlock) {
    console.log('README.md recent activity content unchanged; skipping write to avoid empty commit.');
    return;
  }

  const syncedAt = formatCompactCST(new Date()).full;
  const replacement = `${START_MARKER}\n${newTableBlock}\n\n<sub>Last synced via GitHub Actions: ${syncedAt} CST</sub>\n${END_MARKER}`;
  const updated = readme.slice(0, startIdx) + replacement + readme.slice(endIdx + END_MARKER.length);

  await fs.writeFile(README_PATH, updated, 'utf8');
  console.log(`Updated README.md with ${selected.length} recent activity items.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
