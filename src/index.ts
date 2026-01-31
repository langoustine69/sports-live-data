import { createAgent } from '@lucid-agents/core';
import { http } from '@lucid-agents/http';
import { createAgentApp } from '@lucid-agents/hono';
import { payments, paymentsFromEnv } from '@lucid-agents/payments';
import { z } from 'zod';

const ESPN_BASE = 'https://site.api.espn.com/apis/site/v2/sports';

const SPORTS_MAP: Record<string, { sport: string; league: string; name: string }> = {
  nba: { sport: 'basketball', league: 'nba', name: 'NBA Basketball' },
  nfl: { sport: 'football', league: 'nfl', name: 'NFL Football' },
  mlb: { sport: 'baseball', league: 'mlb', name: 'MLB Baseball' },
  nhl: { sport: 'hockey', league: 'nhl', name: 'NHL Hockey' },
  epl: { sport: 'soccer', league: 'eng.1', name: 'English Premier League' },
  laliga: { sport: 'soccer', league: 'esp.1', name: 'La Liga' },
  bundesliga: { sport: 'soccer', league: 'ger.1', name: 'Bundesliga' },
  seriea: { sport: 'soccer', league: 'ita.1', name: 'Serie A' },
  mls: { sport: 'soccer', league: 'usa.1', name: 'MLS' },
  ncaaf: { sport: 'football', league: 'college-football', name: 'NCAA Football' },
  ncaab: { sport: 'basketball', league: 'mens-college-basketball', name: 'NCAA Basketball' },
};

async function fetchESPN(path: string) {
  const response = await fetch(`${ESPN_BASE}/${path}`);
  if (!response.ok) throw new Error(`ESPN API error: ${response.status}`);
  return response.json();
}

const agent = await createAgent({
  name: 'sports-live-data',
  version: '1.0.0',
  description: 'Live sports scores, standings, and schedules from ESPN. Multi-league coverage: NBA, NFL, MLB, NHL, EPL, La Liga, and more.',
})
  .use(http())
  .use(payments({ config: paymentsFromEnv() }))
  .build();

const { app, addEntrypoint } = await createAgentApp(agent);

// === FREE: Overview of available sports ===
addEntrypoint({
  key: 'overview',
  description: 'Free overview of supported sports/leagues and sample live data',
  input: z.object({}),
  price: { amount: 0 },
  handler: async () => {
    // Fetch sample live data from NBA
    const nbaData = await fetchESPN('basketball/nba/scoreboard');
    const sampleGames = (nbaData.events || []).slice(0, 2).map((e: any) => ({
      name: e.name,
      status: e.status?.type?.shortDetail,
    }));

    return {
      output: {
        supportedLeagues: Object.entries(SPORTS_MAP).map(([key, val]) => ({
          code: key,
          name: val.name,
        })),
        sampleLiveScores: sampleGames,
        endpoints: ['scores', 'standings', 'schedule', 'team', 'report'],
        fetchedAt: new Date().toISOString(),
        dataSource: 'ESPN API (live)',
      },
    };
  },
});

// === PAID $0.001: Live scores for a league ===
addEntrypoint({
  key: 'scores',
  description: 'Get live scores for a specific league',
  input: z.object({
    league: z.enum(['nba', 'nfl', 'mlb', 'nhl', 'epl', 'laliga', 'bundesliga', 'seriea', 'mls', 'ncaaf', 'ncaab']),
  }),
  price: { amount: 1000 },
  handler: async (ctx) => {
    const config = SPORTS_MAP[ctx.input.league];
    const data = await fetchESPN(`${config.sport}/${config.league}/scoreboard`);

    const games = (data.events || []).map((e: any) => ({
      id: e.id,
      name: e.name,
      date: e.date,
      status: e.status?.type?.shortDetail,
      completed: e.status?.type?.completed,
      competitors: e.competitions?.[0]?.competitors?.map((c: any) => ({
        team: c.team?.displayName,
        score: c.score,
        homeAway: c.homeAway,
        winner: c.winner,
      })),
    }));

    return {
      output: {
        league: config.name,
        gameCount: games.length,
        games,
        fetchedAt: new Date().toISOString(),
      },
    };
  },
});

// === PAID $0.002: League standings ===
addEntrypoint({
  key: 'standings',
  description: 'Get current standings for a league',
  input: z.object({
    league: z.enum(['nba', 'nfl', 'mlb', 'nhl', 'epl', 'laliga', 'bundesliga', 'seriea', 'mls', 'ncaaf', 'ncaab']),
  }),
  price: { amount: 2000 },
  handler: async (ctx) => {
    const config = SPORTS_MAP[ctx.input.league];
    const data = await fetchESPN(`${config.sport}/${config.league}/standings`);

    const standings = (data.children || []).map((group: any) => ({
      name: group.name,
      teams: (group.standings?.entries || []).slice(0, 10).map((entry: any) => ({
        rank: entry.stats?.find((s: any) => s.name === 'rank')?.value,
        team: entry.team?.displayName,
        wins: entry.stats?.find((s: any) => s.name === 'wins')?.value,
        losses: entry.stats?.find((s: any) => s.name === 'losses')?.value,
        winPercent: entry.stats?.find((s: any) => s.name === 'winPercent')?.value,
        gamesBack: entry.stats?.find((s: any) => s.name === 'gamesBehind')?.value,
      })),
    }));

    return {
      output: {
        league: config.name,
        standings,
        fetchedAt: new Date().toISOString(),
      },
    };
  },
});

// === PAID $0.002: Upcoming schedule ===
addEntrypoint({
  key: 'schedule',
  description: 'Get upcoming games schedule for a league',
  input: z.object({
    league: z.enum(['nba', 'nfl', 'mlb', 'nhl', 'epl', 'laliga', 'bundesliga', 'seriea', 'mls', 'ncaaf', 'ncaab']),
    days: z.number().min(1).max(14).optional().default(7),
  }),
  price: { amount: 2000 },
  handler: async (ctx) => {
    const config = SPORTS_MAP[ctx.input.league];
    const data = await fetchESPN(`${config.sport}/${config.league}/scoreboard`);

    const now = new Date();
    const cutoff = new Date(now.getTime() + ctx.input.days * 24 * 60 * 60 * 1000);

    const upcoming = (data.events || [])
      .filter((e: any) => {
        const gameDate = new Date(e.date);
        return gameDate >= now && gameDate <= cutoff;
      })
      .map((e: any) => ({
        id: e.id,
        name: e.name,
        date: e.date,
        venue: e.competitions?.[0]?.venue?.fullName,
        broadcast: e.competitions?.[0]?.broadcasts?.[0]?.names?.[0],
      }));

    return {
      output: {
        league: config.name,
        daysAhead: ctx.input.days,
        upcomingGames: upcoming.length,
        schedule: upcoming,
        fetchedAt: new Date().toISOString(),
      },
    };
  },
});

// === PAID $0.003: Team details ===
addEntrypoint({
  key: 'team',
  description: 'Get team details, record, and roster info',
  input: z.object({
    league: z.enum(['nba', 'nfl', 'mlb', 'nhl', 'epl', 'laliga', 'bundesliga', 'seriea', 'mls', 'ncaaf', 'ncaab']),
    teamId: z.string().describe('ESPN team ID (e.g., "lal" for Lakers, "dal" for Cowboys)'),
  }),
  price: { amount: 3000 },
  handler: async (ctx) => {
    const config = SPORTS_MAP[ctx.input.league];

    // Fetch team info
    const teamData = await fetchESPN(`${config.sport}/${config.league}/teams/${ctx.input.teamId}`);
    const team = teamData.team;

    // Try to get roster
    let roster: any[] = [];
    try {
      const rosterData = await fetchESPN(`${config.sport}/${config.league}/teams/${ctx.input.teamId}/roster`);
      roster = (rosterData.athletes || []).slice(0, 10).map((a: any) => ({
        name: a.fullName,
        position: a.position?.abbreviation,
        jersey: a.jersey,
      }));
    } catch {
      // Roster not available for all teams
    }

    return {
      output: {
        team: {
          id: team?.id,
          name: team?.displayName,
          abbreviation: team?.abbreviation,
          location: team?.location,
          logo: team?.logos?.[0]?.href,
          color: team?.color,
        },
        record: team?.record?.items?.[0]?.summary,
        standing: team?.standingSummary,
        roster: roster.length > 0 ? roster : 'Not available for this league',
        fetchedAt: new Date().toISOString(),
      },
    };
  },
});

// === PAID $0.005: Full league report ===
addEntrypoint({
  key: 'report',
  description: 'Comprehensive league report: scores + standings + schedule combined',
  input: z.object({
    league: z.enum(['nba', 'nfl', 'mlb', 'nhl', 'epl', 'laliga', 'bundesliga', 'seriea', 'mls', 'ncaaf', 'ncaab']),
  }),
  price: { amount: 5000 },
  handler: async (ctx) => {
    const config = SPORTS_MAP[ctx.input.league];

    const [scoreboardData, standingsData] = await Promise.all([
      fetchESPN(`${config.sport}/${config.league}/scoreboard`),
      fetchESPN(`${config.sport}/${config.league}/standings`).catch(() => null),
    ]);

    // Live/recent games
    const games = (scoreboardData.events || []).slice(0, 10).map((e: any) => ({
      name: e.name,
      date: e.date,
      status: e.status?.type?.shortDetail,
      scores: e.competitions?.[0]?.competitors?.map((c: any) => ({
        team: c.team?.abbreviation,
        score: c.score,
      })),
    }));

    // Standings (top teams)
    const topTeams = standingsData?.children?.[0]?.standings?.entries?.slice(0, 5).map((entry: any) => ({
      team: entry.team?.displayName,
      record: `${entry.stats?.find((s: any) => s.name === 'wins')?.value || 0}-${entry.stats?.find((s: any) => s.name === 'losses')?.value || 0}`,
    })) || [];

    return {
      output: {
        league: config.name,
        liveGames: games.filter((g: any) => !g.status?.includes('Final')).length,
        completedToday: games.filter((g: any) => g.status?.includes('Final')).length,
        games,
        topStandings: topTeams,
        generatedAt: new Date().toISOString(),
        dataSources: ['ESPN Scoreboard API', 'ESPN Standings API'],
      },
    };
  },
});

const port = Number(process.env.PORT ?? 3000);
console.log(`🏀 Sports Live Data Agent running on port ${port}`);

export default { port, fetch: app.fetch };
