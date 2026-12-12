import fs from 'node:fs/promises';
import path from 'node:path';

const USERNAME = 'FightJs';
const ASSETS_DIR = path.resolve(process.cwd(), 'assets');
const CONTRIB_3D_NIGHT = path.resolve(process.cwd(), 'profile-3d-contrib', 'profile-night-green.svg');
const SNAKE_FILES = [
  path.join(ASSETS_DIR, 'github-snake-dark.svg'),
  path.join(ASSETS_DIR, 'github-snake.svg'),
];

const GRAPHQL_QUERY = `
query($login: String!) {
  user(login: $login) {
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      totalPullRequestReviewContributions
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
          }
        }
      }
    }
    repositories(ownerAffiliations: OWNER, privacy: PUBLIC, first: 100) {
      totalCount
      nodes {
        stargazerCount
      }
    }
  }
}
`;

async function fetchTelemetry() {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!token) {
    throw new Error('GITHUB_TOKEN (or GH_TOKEN) is required for GitHub GraphQL telemetry.');
  }

  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': `${USERNAME}-telemetry-generator`,
    },
    body: JSON.stringify({
      query: GRAPHQL_QUERY,
      variables: { login: USERNAME },
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`GraphQL HTTP ${res.status}: ${text}`);
  }

  const json = await res.json();
  if (json.errors) {
    throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`);
  }

  const user = json.data.user;
  const col = user.contributionsCollection;
  const days = col.contributionCalendar.weeks.flatMap((w) => w.contributionDays);
  const totalStars = user.repositories.nodes.reduce((sum, r) => sum + (r.stargazerCount || 0), 0);

  return {
    totalContributions: col.contributionCalendar.totalContributions,
    totalCommits: col.totalCommitContributions,
    totalPRs: col.totalPullRequestContributions,
    totalReviews: col.totalPullRequestReviewContributions,
    publicRepos: user.repositories.totalCount,
    totalStars,
    days,
  };
}

function buildSmoothPath(points) {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;

  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    // Clamp control point Y inside chart bounds so smooth curve never dips below baseline
    const minY = Math.min(p1.y, p2.y);
    const maxY = Math.max(p1.y, p2.y);
    const safeCp1y = Math.max(minY - 6, Math.min(maxY + 6, cp1y));
    const safeCp2y = Math.max(minY - 6, Math.min(maxY + 6, cp2y));

    d += ` C ${cp1x.toFixed(1)} ${safeCp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${safeCp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

function renderBannerSvg(telemetry, mode) {
  const isDark = mode === 'dark';
  const c = isDark
    ? {
        bg: '#0d1117',
        surface: '#161b22',
        border: '#21262d',
        grid: '#161b22',
        accent: '#b5e853',
        accentSoft: '#1f3a1e',
        text: '#e6edf3',
        subtext: '#c9d1d9',
        muted: '#8b949e',
      }
    : {
        bg: '#ffffff',
        surface: '#f6f8fa',
        border: '#d0d7de',
        grid: '#f0f3f6',
        accent: '#3f6212',
        accentSoft: '#ecfccb',
        text: '#1f2328',
        subtext: '#24292f',
        muted: '#57606a',
      };

  const last30 = telemetry.days.slice(-30);
  const max30 = Math.max(1, ...last30.map((d) => d.contributionCount));
  const sparkX = 536;
  const sparkY = 128;
  const sparkW = 256;
  const sparkH = 44;

  const sparkPts = last30.map((d, idx) => ({
    x: sparkX + (idx / Math.max(1, last30.length - 1)) * sparkW,
    y: sparkY + sparkH - (d.contributionCount / max30) * sparkH,
  }));
  const sparkLine = buildSmoothPath(sparkPts);
  const sparkArea = `${sparkLine} L ${(sparkX + sparkW).toFixed(1)} ${(sparkY + sparkH).toFixed(1)} L ${sparkX.toFixed(1)} ${(sparkY + sparkH).toFixed(1)} Z`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 840 240" width="840" height="240" role="img" aria-label="FightJs Terminal Banner (${mode})">
  <defs>
    <pattern id="grid-${mode}" width="28" height="28" patternUnits="userSpaceOnUse">
      <path d="M 28 0 L 0 0 0 28" fill="none" stroke="${c.grid}" stroke-width="1"/>
    </pattern>
    <linearGradient id="accentGlow-${mode}" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="${c.accent}" stop-opacity="0"/>
      <stop offset="50%" stop-color="${c.accent}" stop-opacity="0.9"/>
      <stop offset="100%" stop-color="${c.accent}" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="sparkFill-${mode}" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${c.accent}" stop-opacity="0.32"/>
      <stop offset="100%" stop-color="${c.accent}" stop-opacity="0.02"/>
    </linearGradient>
    <clipPath id="frameClip-${mode}">
      <rect x="2" y="2" width="836" height="236" rx="12" ry="12"/>
    </clipPath>
    <style>
      .mono { font-family: 'JetBrains Mono', 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace; }
      .sans { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif; }
      @keyframes blink { 0%, 49% { opacity: 1; } 50%, 100% { opacity: 0; } }
      @keyframes pulseDot { 0%, 100% { opacity: 1; } 50% { opacity: 0.3; } }
      .cursor { animation: blink 1.05s steps(1, end) infinite; }
      .live-dot { animation: pulseDot 2s ease-in-out infinite; }
    </style>
  </defs>

  <rect x="2" y="2" width="836" height="236" rx="12" ry="12" fill="${c.bg}" stroke="${c.border}" stroke-width="2"/>

  <g clip-path="url(#frameClip-${mode})">
    <rect x="0" y="36" width="840" height="204" fill="url(#grid-${mode})"/>

    <!-- Terminal Title Bar -->
    <rect x="0" y="0" width="840" height="36" fill="${c.surface}"/>
    <line x1="0" y1="36" x2="840" y2="36" stroke="${c.border}" stroke-width="1"/>
    <circle cx="22" cy="18" r="5.5" fill="#ff5f56"/>
    <circle cx="40" cy="18" r="5.5" fill="#ffbd2e"/>
    <circle cx="58" cy="18" r="5.5" fill="#27c93f"/>
    <text x="420" y="22" text-anchor="middle" fill="${c.muted}" font-size="12.5" class="mono">fightjs@github:~/profile — zsh</text>

    <!-- Animated Pulse Line -->
    <rect x="-260" y="35" width="260" height="2" fill="url(#accentGlow-${mode})">
      <animate attributeName="x" values="-260;840" dur="4s" repeatCount="indefinite"/>
    </rect>

    <!-- Left Hero Copy -->
    <text x="34" y="74" fill="${c.muted}" font-size="13.5" class="mono">$ cat ./identity.txt</text>
    <text x="34" y="132" fill="${c.accent}" font-size="48" font-weight="700" class="mono" letter-spacing="-1">&gt; FightJs<tspan dx="6" class="cursor" fill="${c.accent}">█</tspan></text>
    <text x="34" y="172" fill="${c.text}" font-size="19.5" font-weight="600" class="sans">AI Applications · Agent Systems · Dev Tools</text>
    <text x="34" y="204" fill="${c.muted}" font-size="13.5" class="mono">GraphRAG · Multi-Agent · Browser-Local Labs · WebGL</text>

    <!-- Right Live Telemetry Card -->
    <rect x="520" y="54" width="288" height="162" rx="10" fill="${c.surface}" stroke="${c.border}" stroke-width="1.5"/>
    <circle cx="540" cy="74" r="4" fill="${c.accent}" class="live-dot"/>
    <text x="552" y="78" fill="${c.accent}" font-size="11.5" font-weight="700" class="mono">LIVE TELEMETRY · 30D PULSE</text>

    <!-- 3 Real KPIs -->
    <text x="536" y="102" fill="${c.muted}" font-size="10.5" class="mono">1Y CONTRIBS</text>
    <text x="630" y="102" fill="${c.muted}" font-size="10.5" class="mono">REPOS</text>
    <text x="716" y="102" fill="${c.muted}" font-size="10.5" class="mono">STARS</text>

    <text x="536" y="120" fill="${c.text}" font-size="16" font-weight="700" class="mono">${telemetry.totalContributions}</text>
    <text x="630" y="120" fill="${c.text}" font-size="16" font-weight="700" class="mono">${telemetry.publicRepos}</text>
    <text x="716" y="120" fill="${c.accent}" font-size="16" font-weight="700" class="mono">${telemetry.totalStars}★</text>

    <!-- 30D Sparkline -->
    <path d="${sparkArea}" fill="url(#sparkFill-${mode})"/>
    <path d="${sparkLine}" fill="none" stroke="${c.accent}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    <text x="536" y="200" fill="${c.muted}" font-size="11" class="mono">commits/yr: ${telemetry.totalCommits}</text>
    <text x="792" y="200" text-anchor="end" fill="${c.muted}" font-size="11" class="mono">status: active</text>
  </g>
</svg>`;
}

function renderPulseSvg(telemetry, mode) {
  const isDark = mode === 'dark';
  const c = isDark
    ? {
        bg: '#0d1117',
        surface: '#161b22',
        border: '#21262d',
        grid: '#21262d',
        accent: '#b5e853',
        text: '#e6edf3',
        muted: '#8b949e',
        heat: ['#161b22', '#1f3a1e', '#3b7a2a', '#76b83e', '#b5e853'],
      }
    : {
        bg: '#ffffff',
        surface: '#f6f8fa',
        border: '#d0d7de',
        grid: '#eaeef2',
        accent: '#4d7c0f',
        text: '#1f2328',
        muted: '#57606a',
        heat: ['#ebedf0', '#d9f99d', '#a3e635', '#65a30d', '#3f6212'],
      };

  const windowDays = telemetry.days.slice(-84); // 12 weeks
  const total12w = windowDays.reduce((s, d) => s + d.contributionCount, 0);
  const activeDays = windowDays.filter((d) => d.contributionCount > 0).length;

  let peakDay = windowDays[0] || { date: '', contributionCount: 0 };
  for (const d of windowDays) {
    if (d.contributionCount >= peakDay.contributionCount) peakDay = d;
  }
  const maxVal = Math.max(4, peakDay.contributionCount);

  const chartX = 56;
  const chartY = 92;
  const chartW = 1024;
  const chartH = 110;

  const pts = windowDays.map((d, idx) => ({
    x: chartX + (idx / Math.max(1, windowDays.length - 1)) * chartW,
    y: chartY + chartH - (d.contributionCount / maxVal) * chartH,
    d,
  }));

  const linePath = buildSmoothPath(pts);
  const areaPath = `${linePath} L ${(chartX + chartW).toFixed(1)} ${(chartY + chartH).toFixed(1)} L ${chartX.toFixed(1)} ${(chartY + chartH).toFixed(1)} Z`;

  const peakPt = pts.reduce((best, p) => (p.d.contributionCount >= best.d.contributionCount ? p : best), pts[0]);
  const peakLabelX = Math.max(chartX + 64, Math.min(chartX + chartW - 64, peakPt.x));
  const peakBoxTop = Math.max(52, peakPt.y - 34);
  const peakTextY = peakBoxTop + 14;

  // Horizontal gridlines (0, 50%, 100%)
  const midVal = Math.round(maxVal / 2);
  const gridLines = [
    { y: chartY, label: `${maxVal}` },
    { y: chartY + chartH / 2, label: `${midVal}` },
    { y: chartY + chartH, label: '0' },
  ];

  // X-axis date ticks (every 14 days + last day)
  const tickIndices = [0, 14, 28, 42, 56, 70, windowDays.length - 1].filter(
    (i) => i >= 0 && i < windowDays.length
  );

  // 84-day bottom strip cells
  const cellGap = 2.5;
  const cellW = (chartW - cellGap * (windowDays.length - 1)) / windowDays.length;
  const stripY = 236;
  const stripCells = windowDays
    .map((d, idx) => {
      const cnt = d.contributionCount;
      let level = 0;
      if (cnt > 0) {
        const ratio = cnt / maxVal;
        level = ratio > 0.72 ? 4 : ratio > 0.42 ? 3 : ratio > 0.16 ? 2 : 1;
      }
      const x = chartX + idx * (cellW + cellGap);
      return `<rect x="${x.toFixed(1)}" y="${stripY}" width="${cellW.toFixed(1)}" height="12" rx="2.5" fill="${c.heat[level]}"/>`;
    })
    .join('\n    ');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1120 272" width="1120" height="272" role="img" aria-label="FightJs 12-Week Contribution Pulse (${mode})">
  <defs>
    <linearGradient id="pulseFill-${mode}" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${c.accent}" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="${c.accent}" stop-opacity="0.02"/>
    </linearGradient>
    <style>
      .mono { font-family: 'JetBrains Mono', 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace; }
    </style>
  </defs>

  <rect x="1" y="1" width="1118" height="270" rx="12" fill="${c.bg}" stroke="${c.border}" stroke-width="2"/>

  <!-- Header Telemetry Bar -->
  <text x="28" y="34" fill="${c.accent}" font-size="14" font-weight="700" class="mono">$ git pulse --window=12w</text>
  <text x="268" y="34" fill="${c.muted}" font-size="12.5" class="mono">(${windowDays[0]?.date ?? ''} → ${windowDays[windowDays.length - 1]?.date ?? ''})</text>

  <g transform="translate(560, 14)">
    <rect x="0" y="0" width="124" height="28" rx="6" fill="${c.surface}" stroke="${c.border}"/>
    <text x="62" y="18" text-anchor="middle" fill="${c.text}" font-size="11.5" class="mono">1Y: <tspan fill="${c.accent}" font-weight="700">${telemetry.totalContributions}</tspan></text>

    <rect x="134" y="0" width="132" height="28" rx="6" fill="${c.surface}" stroke="${c.border}"/>
    <text x="200" y="18" text-anchor="middle" fill="${c.text}" font-size="11.5" class="mono">12W: <tspan fill="${c.accent}" font-weight="700">${total12w}</tspan></text>

    <rect x="276" y="0" width="136" height="28" rx="6" fill="${c.surface}" stroke="${c.border}"/>
    <text x="344" y="18" text-anchor="middle" fill="${c.text}" font-size="11.5" class="mono">ACTIVE: <tspan fill="${c.accent}" font-weight="700">${activeDays}/84d</tspan></text>

    <rect x="422" y="0" width="110" height="28" rx="6" fill="${c.surface}" stroke="${c.border}"/>
    <text x="477" y="18" text-anchor="middle" fill="${c.text}" font-size="11.5" class="mono">PEAK: <tspan fill="${c.accent}" font-weight="700">${peakDay.contributionCount}/d</tspan></text>
  </g>

  <!-- Gridlines -->
  ${gridLines
    .map(
      (g) =>
        `<line x1="${chartX}" y1="${g.y}" x2="${chartX + chartW}" y2="${g.y}" stroke="${c.grid}" stroke-dasharray="4 4"/>\n  <text x="${chartX - 10}" y="${g.y + 4}" text-anchor="end" fill="${c.muted}" font-size="11" class="mono">${g.label}</text>`
    )
    .join('\n  ')}

  <!-- Area & Curve -->
  <path d="${areaPath}" fill="url(#pulseFill-${mode})"/>
  <path id="pulseCurve-${mode}" d="${linePath}" fill="none" stroke="${c.accent}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>

  <!-- Animated Tracer Dot -->
  <circle r="4.5" fill="${c.accent}" opacity="0.9">
    <animateMotion dur="7s" repeatCount="indefinite" path="${linePath}"/>
  </circle>

  <!-- Peak Callout -->
  <line x1="${peakPt.x.toFixed(1)}" y1="${(peakBoxTop + 20).toFixed(1)}" x2="${peakPt.x.toFixed(1)}" y2="${(peakPt.y - 5).toFixed(1)}" stroke="${c.accent}" stroke-width="1.2" stroke-opacity="0.75"/>
  <circle cx="${peakPt.x.toFixed(1)}" cy="${peakPt.y.toFixed(1)}" r="5" fill="${c.bg}" stroke="${c.accent}" stroke-width="2.5"/>
  <rect x="${(peakLabelX - 58).toFixed(1)}" y="${peakBoxTop.toFixed(1)}" width="116" height="20" rx="5" fill="${c.surface}" stroke="${c.accent}" stroke-opacity="0.7"/>
  <text x="${peakLabelX.toFixed(1)}" y="${peakTextY.toFixed(1)}" text-anchor="middle" fill="${c.accent}" font-size="10.5" font-weight="700" class="mono">${peakDay.date.slice(5)} · ${peakDay.contributionCount}</text>

  <!-- X-Axis Ticks -->
  ${tickIndices
    .map((idx) => {
      const p = pts[idx];
      const anchor = idx === 0 ? 'start' : idx === windowDays.length - 1 ? 'end' : 'middle';
      return `<text x="${p.x.toFixed(1)}" y="222" text-anchor="${anchor}" fill="${c.muted}" font-size="11" class="mono">${p.d.date.slice(5)}</text>`;
    })
    .join('\n  ')}

  <!-- 12W Heatmap Strip -->
  <g>
    ${stripCells}
  </g>
</svg>`;
}

async function normalize3dContribBg() {
  try {
    const content = await fs.readFile(CONTRIB_3D_NIGHT, 'utf8');
    const updated = content
      .replace(/#00000f/gi, '#0d1117')
      .replace(/rgb\(\s*255\s*,\s*200\s*,\s*55\s*\)/gi, '#b5e853');
    if (updated !== content) {
      await fs.writeFile(CONTRIB_3D_NIGHT, updated, 'utf8');
      console.log('Normalized profile-night-green.svg background and accent colors.');
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.warn('Could not normalize 3D contrib background:', err.message);
    }
  }
}

async function cropSnakeSvgs(colsToTrim = 17) {
  const dx = colsToTrim * 16; // 272px
  const oldGridW = 848;
  const newGridW = oldGridW - dx; // 576px
  const scale = newGridW / oldGridW;

  for (const filePath of SNAKE_FILES) {
    try {
      const content = await fs.readFile(filePath, 'utf8');
      const vbMatch = content.match(
        /<svg\s+viewBox="(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)"\s+width="(\d+(?:\.\d+)?)"\s+height="(\d+(?:\.\d+)?)"/
      );
      if (!vbMatch) continue;

      const minX = Number(vbMatch[1]);
      const minY = Number(vbMatch[2]);
      const w = Number(vbMatch[3]);
      const h = Number(vbMatch[4]);

      // Idempotent guard: already cropped
      if (minX >= 200 || w <= 700) continue;

      const newMinX = minX + dx;
      const newW = w - dx;

      let updated = content.replace(
        vbMatch[0],
        `<svg viewBox="${newMinX} ${minY} ${newW} ${h}" width="${newW}" height="${h}"`
      );

      // Rescale bottom progress bar rects to span the cropped grid width
      updated = updated.replace(/<rect class="u([^"]*)"([^>]*)\/>/g, (full, cls, attrs) => {
        const wMatch = attrs.match(/\bwidth="([\d.]+)"/);
        const xMatch = attrs.match(/\bx="([\d.]+)"/);
        if (!wMatch || !xMatch) return full;

        const wNew = (Number(wMatch[1]) * scale).toFixed(1);
        const xNew = (dx + Number(xMatch[1]) * scale).toFixed(1);
        const newAttrs = attrs
          .replace(/\bwidth="[\d.]+"/, `width="${wNew}"`)
          .replace(/\bx="[\d.]+"/, `x="${xNew}"`);
        return `<rect class="u${cls}"${newAttrs}/>`;
      });

      if (updated !== content) {
        await fs.writeFile(filePath, updated, 'utf8');
        console.log(`Cropped ${path.basename(filePath)} left by ${colsToTrim} columns (viewBox=${newMinX} ${minY} ${newW} ${h}).`);
      }
    } catch (err) {
      if (err.code !== 'ENOENT') {
        console.warn(`Could not crop ${path.basename(filePath)}:`, err.message);
      }
    }
  }
}

async function main() {
  await fs.mkdir(ASSETS_DIR, { recursive: true });
  const telemetry = await fetchTelemetry();

  await Promise.all([
    fs.writeFile(path.join(ASSETS_DIR, 'banner-dark.svg'), renderBannerSvg(telemetry, 'dark'), 'utf8'),
    fs.writeFile(path.join(ASSETS_DIR, 'banner-light.svg'), renderBannerSvg(telemetry, 'light'), 'utf8'),
    fs.writeFile(path.join(ASSETS_DIR, 'pulse-dark.svg'), renderPulseSvg(telemetry, 'dark'), 'utf8'),
    fs.writeFile(path.join(ASSETS_DIR, 'pulse-light.svg'), renderPulseSvg(telemetry, 'light'), 'utf8'),
    normalize3dContribBg(),
    cropSnakeSvgs(17),
  ]);

  console.log(
    `Generated telemetry SVGs: 1Y=${telemetry.totalContributions}, commits=${telemetry.totalCommits}, repos=${telemetry.publicRepos}, stars=${telemetry.totalStars}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
