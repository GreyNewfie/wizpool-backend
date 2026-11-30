import { Router, Request, Response } from 'express';
import { supabase } from '../db';
import getLeagueData from '../services/leagueDataService';
import { AuthenticatedRequest } from '../types/auth';
import { CompletePoolData } from '../types/pool';

const router = Router();

router.get('/:poolId', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;

  if (!authReq.auth.userId) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const { userId } = authReq.auth;
  console.log('User ID:', userId);

  try {
    const { poolId } = req.params;

    if (!poolId) {
      return res
        .status(400)
        .send('A Pool ID is required in order to get complete pool data');
    }

    // First check if the pool exists
    const { data: pool, error } = await supabase
      .from('pools')
      .select(
        `
			*,
			user_pools(user_id, role),
			pool_players (
				player_id,
				user_id,
				player_team_name,
				players (
					name
				)
			)
			`,
      )
      .eq('id', poolId)
      .single();

    if (error) {
      if (error.code === 'PGRST116')
        return res
          .status(404)
          .json({ error: `Pool with id ${poolId} not found` });

      throw error;
    }

    // Authorization check: verify user belongs to this pool
    const currentUserPool = pool.user_pools?.find(
      (up: any) => up.user_id === userId,
    );
    if (!currentUserPool) {
      return res
        .status(403)
        .json({ error: 'You do not have access to this pool' });
    }

    // Fetch player_teams separately for this pool
    const { data: playerTeamsData, error: playerTeamsError } = await supabase
      .from('player_teams')
      .select('player_id, team_key')
      .eq('pool_id', poolId);

    if (playerTeamsError) throw playerTeamsError;

    // Group player_teams by player_id
    const playerTeamsMap: Record<string, string[]> = {};
    for (const pt of playerTeamsData || []) {
      if (!playerTeamsMap[pt.player_id]) {
        playerTeamsMap[pt.player_id] = [];
      }
      playerTeamsMap[pt.player_id].push(pt.team_key);
    }

    const { data: invitations, error: invitationsError } = await supabase
      .from('pool_invitations')
      .select('player_id, status, invitee_id')
      .eq('pool_id', poolId);

    if (invitationsError) throw invitationsError;

    const invitationsMap: Record<
      string,
      { status: string; inviteeId?: string | null }
    > = {};
    invitations?.forEach((invite) => {
      invitationsMap[invite.player_id] = {
        status: invite.status,
        inviteeId: invite.invitee_id,
      };
    });

    const { data: draftSession, error: draftError } = await supabase
      .from('draft_sessions')
      .select('*')
      .eq('pool_id', poolId)
      .in('status', ['pre_draft', 'drafting', 'paused'])
      .maybeSingle();

    if (draftError) console.error('Error fetching draft session:', draftError);

    const leagueData = await getLeagueData(String(pool.league));

    const adminUserId = pool.user_pools?.find(
      (up: any) => up.role === 'admin',
    )?.user_id;

    // Older pools left the creator's user_id null and treated the first player
    // as that creator. Row order is not stable, so only use that fallback when
    // the creator is not already linked to a real player.
    const creatorUserId = adminUserId || userId;
    const creatorAlreadyLinked = pool.pool_players.some((pp: any) => {
      const inviteeId = invitationsMap[pp.player_id]?.inviteeId;
      return pp.user_id === creatorUserId || inviteeId === creatorUserId;
    });

    const playersWithStats = pool.pool_players.map((pp: any, index: number) => {
      const teamKeys = playerTeamsMap[pp.player_id] || [];
      const playerTeams = teamKeys.map((teamKey: string) => {
        const stats = leagueData.find((t) => t.key === teamKey);
        return {
          key: teamKey,
          ...stats,
        };
      });

      const totalWins = playerTeams.reduce(
        (sum: number, t: any) => sum + (t.wins || 0),
        0,
      );
      const totalLosses = playerTeams.reduce(
        (sum: number, t: any) => sum + (t.losses || 0),
        0,
      );

      const resolvedUserId =
        pp.user_id ||
        invitationsMap[pp.player_id]?.inviteeId ||
        (index === 0 && !creatorAlreadyLinked ? creatorUserId : null);

      return {
        id: pp.player_id,
        name: pp.players.name,
        teamName: pp.player_team_name,
        userId: resolvedUserId,
        inviteStatus:
          invitationsMap[pp.player_id]?.status ||
          (resolvedUserId ? 'accepted' : 'pending'),
        teams: playerTeams,
        totalWins,
        totalLosses,
      };
    });

    const completePoolData: CompletePoolData = {
      id: pool.id,
      name: pool.name,
      league: pool.league,
      dateUpdated: pool.updated_at,
      dateCreated: pool.created_at,
      players: playersWithStats,
      userId: userId,
      userRole: currentUserPool.role,
      draftSession: draftSession || null,
    };

    res.status(200).json(completePoolData);
  } catch (error) {
    console.error('Error retrieving complete pool data from database:', error);
    res.status(500).json({
      error: 'Failed to retrieve complete pool data',
      details: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

router.post('/', async (req, res) => {
  const authReq = req as AuthenticatedRequest;

  if (!authReq.auth.userId) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    const poolData = req.body as CompletePoolData;

    if (
      !poolData.id ||
      !poolData.name ||
      !poolData.league ||
      !poolData.players ||
      !poolData.userId
    ) {
      return res.status(400).json({
        error: 'Pool id, name, league, players, and userId are required',
      });
    }

    // 1. Insert pool data
    const { error: poolError } = await supabase.from('pools').insert({
      id: poolData.id,
      name: poolData.name,
      league: poolData.league,
    });

    if (poolError) throw poolError;

    // 2. Bulk upsert players
    const playersToInsert = poolData.players.map((p) => ({
      id: p.id,
      name: p.name,
    }));

    const { error: playersError } = await supabase
      .from('players')
      .upsert(playersToInsert);

    if (playersError) throw playersError;

    // 3. Bulk insert pool players
    const poolPlayersToInsert = poolData.players.map((p, index) => ({
      pool_id: poolData.id,
      pool_name: poolData.name,
      player_id: p.id,
      player_team_name: p.teamName || '',
      user_id: p.userId || (index === 0 ? poolData.userId : null),
    }));

    const { error: poolPlayersError } = await supabase
      .from('pool_players')
      .insert(poolPlayersToInsert);

    if (poolPlayersError) throw poolPlayersError;

    // 4. Bulk insert player teams
    const playerTeamsToInsert = poolData.players.flatMap((p) =>
      p.teams.map((t) => ({
        player_id: p.id,
        team_key: t.key,
        pool_id: poolData.id,
      })),
    );

    const { error: teamsError } = await supabase
      .from('player_teams')
      .insert(playerTeamsToInsert);

    if (teamsError) throw teamsError;

    // 5. Insert user_pools relationship and make creator the admin
    const { error: userPoolError } = await supabase.from('user_pools').insert({
      user_id: poolData.userId,
      pool_id: poolData.id,
      role: 'admin',
    });

    if (userPoolError) throw userPoolError;

    res.status(201).json({
      message: 'Complete pool data stored successfully',
      poolId: poolData.id,
    });
  } catch (error) {
    console.error('Error storing complete pool data:', error);
    res.status(500).json({
      error: 'failed to store complete pool data',
      details: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

router.put('/:poolId', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;

  if (!authReq.auth.userId)
    return res.status(401).json({ error: 'Unauthorized' });

  const { poolId } = req.params;
  const poolData = req.body as CompletePoolData;

  if (!poolData.players)
    return res
      .status(400)
      .json({ error: 'Players and teams are required to update the pool' });

  try {
    // 1. Update Pool Name (if changed)
    const { error: poolError } = await supabase
      .from('pools')
      .update({ name: poolData.name })
      .eq('id', poolId);
    if (poolError) throw poolError;

    // 2. Upsert Players (Handles both new and updated names)
    const playersToUpsert = poolData.players.map((p) => ({
      id: p.id,
      name: p.name,
    }));
    const { error: playersError } = await supabase
      .from('players')
      .upsert(playersToUpsert);
    if (playersError) throw playersError;

    // 3. Sync Pool Players
    const poolPlayersToUpsert = poolData.players.map((p) => ({
      pool_id: poolId,
      pool_name: poolData.name,
      player_id: p.id,
      player_team_name: p.teamName || '',
      ...(p.userId ? { user_id: p.userId } : {}),
    }));
    const { error: ppError } = await supabase
      .from('pool_players')
      .upsert(poolPlayersToUpsert);
    if (ppError) throw ppError;

    // 4. Sync Player Teams (Delete existing for this pool, then re-insert)
    const { error: delError } = await supabase
      .from('player_teams')
      .delete()
      .eq('pool_id', poolId);
    if (delError) throw delError;

    const playerTeamsToInsert = poolData.players.flatMap((p) =>
      p.teams.map((t) => ({
        player_id: p.id,
        team_key: t.key,
        pool_id: poolId,
      })),
    );

    const { error: teamsError } = await supabase
      .from('player_teams')
      .insert(playerTeamsToInsert);
    if (teamsError) throw teamsError;

    res.status(200).json({
      message: 'Complete pool data updated successfully',
      poolId: poolId,
    });
  } catch (error) {
    console.error('Error updating pool data: ', error);
    res.status(500).json({
      error: 'Failed to update complete pool data',
      details: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

export default router;
