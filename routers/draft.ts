import { Router, Request, Response } from 'express';
import {
  AuthenticatedRequest,
  StartDraftRequest,
  InitDraftRequest,
  DraftPick,
} from '../types/index';
import { supabase } from '../db';
import {
  shuffle,
  generateSnakeOrder,
  generateLinearOrder,
  generateWeightedOrder,
} from '../services/draftServices';
import getLeagueData from '../services/leagueDataService';

const router = Router();

async function executePick(
  sessionId: string,
  playerId: string,
  teamKey: string,
  currentPickIndex: number,
  pickOrder: string[],
  poolId: string,
  settings: any,
) {
  const { error: savePickError } = await supabase.from('draft_picks').insert({
    session_id: sessionId,
    player_id: playerId,
    team_key: teamKey,
    pick_number: currentPickIndex,
  });

  if (savePickError) throw savePickError;

  const newIndex = currentPickIndex + 1;
  const isComplete = newIndex >= pickOrder.length;

  const revealUntil = new Date(Date.now() + PICK_REVEAL_MS);
  const secondsPerPick = settings?.timePerPick || 60;
  const nextExpiresAt = new Date(revealUntil.getTime() + secondsPerPick * 1000);

  const { data: updatedDraftSession, error: updatePickError } = await supabase
    .from('draft_sessions')
    .update({
      current_pick_index: newIndex,
      status: isComplete ? 'completed' : 'drafting',
      expires_at: isComplete ? null : nextExpiresAt.toISOString(),
      settings: {
        ...(settings || {}),
        revealUntil: revealUntil.toISOString(),
      },
    })
    .eq('id', sessionId)
    .select()
    .single();

  if (updatePickError) throw updatePickError;

  // If draft is complete, persist all picks to player_teams
  if (isComplete) {
    const { data: allPicks, error: fetchPicksError } = await supabase
      .from('draft_picks')
      .select('player_id, team_key')
      .eq('session_id', sessionId);

    if (fetchPicksError) throw fetchPicksError;

    const playerTeamsToInsert = allPicks.map((pick) => ({
      player_id: pick.player_id,
      team_key: pick.team_key,
      pool_id: poolId,
    }));

    const { error: insertTeamsError } = await supabase
      .from('player_teams')
      .insert(playerTeamsToInsert);

    if (insertTeamsError) throw insertTeamsError;
  }

  return {
    pick: {
      player_id: playerId,
      team_key: teamKey,
      pick_number: currentPickIndex,
    },
    updatedDraft: updatedDraftSession,
  };
}

async function loadCurrentDraft(sessionId: string) {
  const { data: currentSession, error } = await supabase
    .from('draft_sessions')
    .select('*')
    .eq('id', sessionId)
    .single();

  if (error || !currentSession) return null;

  const { data: latestPick } = await supabase
    .from('draft_picks')
    .select('player_id, team_key, pick_number')
    .eq('session_id', sessionId)
    .order('pick_number', { ascending: false })
    .limit(1)
    .maybeSingle();

  return { currentSession, latestPick: latestPick ?? null };
}

const PAUSE_LIMIT_MS = 10 * 60 * 1000;
const START_DELAY_MS = 15 * 1000;
const PICK_REVEAL_MS = 3 * 1000;

function isAwaitingDraftStart(session: {
  settings?: { startsAt?: string };
}): boolean {
  const startsAt = session.settings?.startsAt;
  if (!startsAt) return false;
  const startsAtMs = new Date(startsAt).getTime();
  return !Number.isNaN(startsAtMs) && Date.now() < startsAtMs;
}

function isPickRevealActive(session: {
  settings?: { revealUntil?: string };
}): boolean {
  const revealUntil = session.settings?.revealUntil;
  if (!revealUntil) return false;
  const revealUntilMs = new Date(revealUntil).getTime();
  return !Number.isNaN(revealUntilMs) && Date.now() < revealUntilMs;
}

router.post('/init', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;

  if (!authReq.auth.userId) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const { poolId, settings } = req.body as InitDraftRequest;

  if (!poolId) {
    return res
      .status(400)
      .json({ error: 'poolId is required to initialize the draft' });
  }

  const { data: existing } = await supabase
    .from('draft_sessions')
    .select('id')
    .eq('pool_id', poolId)
    .in('status', ['pre_draft', 'drafting', 'paused'])
    .single();

  if (existing) {
    return res
      .status(409)
      .json({ message: 'Draft already in progress for this pool' });
  }

  // Create a draft_sessions record
  const { data: draftSession, error: createDraftError } = await supabase
    .from('draft_sessions')
    .insert({
      pool_id: poolId,
      status: 'pre_draft',
      settings: settings,
      pick_order: [],
      current_pick_index: 0,
    })
    .select('*')
    .single();

  if (createDraftError) {
    console.error(
      'Supabase insert error:',
      createDraftError.message,
      createDraftError.details,
    );
    return res.status(500).json({ error: 'Failed to create draft session' });
  }

  // Return draft_session
  console.log('Draft session created:', draftSession);
  res.status(200).json({ draftSession });
});

router.post('/start', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const userId = authReq.auth.userId;

  if (!userId) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const { sessionId, playerOrder } = req.body as StartDraftRequest;

    if (!sessionId)
      return res
        .status(400)
        .json({ error: 'sessionId is required to begin the draft' });

    // Fetch session to get pool_id and status
    const { data: session, error: sessionError } = await supabase
      .from('draft_sessions')
      .select('*')
      .eq('id', sessionId)
      .single();

    if (sessionError) {
      if (sessionError.code === 'PGRST116') {
        return res.status(404).json({ error: 'Draft session not found' });
      }
      throw sessionError;
    }

    // Prevent started or completed drafts from being re-started
    if (session.status !== 'pre_draft')
      return res.status(400).json({
        error: 'Draft cannot be started (already started or completed)',
      });

    // Validate the requester is the pool admin
    const { data: poolAdmin, error: poolAdminError } = await supabase
      .from('user_pools')
      .select('user_id')
      .eq('pool_id', session.pool_id)
      .eq('user_id', userId)
      .eq('role', 'admin')
      .single();

    if (poolAdminError || !poolAdmin)
      return res
        .status(403)
        .json({ error: 'Only the admin can start the draft' });

    // Fetch pool members
    const { data: players, error: fetchPlayersError } = await supabase
      .from('pool_players')
      .select('*')
      .eq('pool_id', session.pool_id);

    if (fetchPlayersError) {
      console.error(
        'Supabase fetch error:',
        fetchPlayersError.message,
        fetchPlayersError.details,
      );
      return res.status(500).json({ error: 'Failed to fetch pool players' });
    }

    if (!players || players.length === 0) {
      return res.status(404).json({ error: 'No players found for this pool' });
    }

    let basePlayerIds: string[];

    if (playerOrder && playerOrder.length > 0) {
      basePlayerIds = playerOrder;
    } else {
      const shuffledPlayers = shuffle(players);
      basePlayerIds = shuffledPlayers.map((p) => p.player_id);
    }

    let fullPickOrder: string[] = [];
    const rounds = session.settings?.teamsPerPlayer || 3;
    const sequence =
      session.settings?.pickSequence || session.pick_sequence || 'snake';

    if (sequence === 'weighted') {
      fullPickOrder = generateWeightedOrder(basePlayerIds);
    } else if (sequence === 'linear') {
      fullPickOrder = generateLinearOrder(basePlayerIds, rounds);
    } else {
      fullPickOrder = generateSnakeOrder(basePlayerIds, rounds);
    }

    const secondsPerPick = session.settings?.timePerPick || 60;
    const now = new Date();
    const startsAt = new Date(now.getTime() + START_DELAY_MS);
    const expiresAt = new Date(startsAt.getTime() + secondsPerPick * 1000);

    // Drafting begins immediately so everyone can enter the room, but the
    // pick clock is scheduled for after the start countdown.
    const { data: updatedSession, error: updatedSessionError } = await supabase
      .from('draft_sessions')
      .update({
        status: 'drafting',
        started_at: now.toISOString(),
        pick_order: fullPickOrder,
        expires_at: expiresAt.toISOString(),
        settings: {
          ...(session.settings || {}),
          startsAt: startsAt.toISOString(),
        },
      })
      .eq('id', sessionId)
      .select()
      .single();

    if (updatedSessionError) throw updatedSessionError;

    // Return updated session
    res.status(200).json({ draftSession: updatedSession });
  } catch (error) {
    console.error('Error starting draft:', error);
    res.status(500).json({ error: 'Failed to start the draft' });
  }
});

router.post('/pause', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const userId = authReq.auth.userId;

  if (!userId) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const { sessionId } = req.body as { sessionId: string };

    if (!sessionId) {
      return res.status(400).json({ error: 'sessionId is required' });
    }

    const { data: session, error: sessionError } = await supabase
      .from('draft_sessions')
      .select('*')
      .eq('id', sessionId)
      .single();

    if (sessionError) {
      if (sessionError.code === 'PGRST116') {
        return res.status(404).json({ error: 'Draft session not found' });
      }
      throw sessionError;
    }

    if (session.status !== 'drafting') {
      return res.status(400).json({ error: 'Draft is not currently active' });
    }

    if (isAwaitingDraftStart(session)) {
      return res
        .status(409)
        .json({ error: 'The draft countdown is still running' });
    }

    const { data: poolAdmin, error: poolAdminError } = await supabase
      .from('user_pools')
      .select('user_id')
      .eq('pool_id', session.pool_id)
      .eq('user_id', userId)
      .eq('role', 'admin')
      .maybeSingle();

    if (poolAdminError || !poolAdmin) {
      return res
        .status(403)
        .json({ error: 'Only the admin can pause the draft' });
    }

    const expiresAtMs = session.expires_at
      ? new Date(session.expires_at).getTime()
      : Date.now();
    const pausedRemainingSeconds = Math.max(
      0,
      Math.ceil((expiresAtMs - Date.now()) / 1000),
    );
    const pauseExpiresAt = new Date(Date.now() + PAUSE_LIMIT_MS);

    const { data: updatedSession, error: updateError } = await supabase
      .from('draft_sessions')
      .update({
        status: 'paused',
        paused_remaining_seconds: pausedRemainingSeconds,
        pause_expires_at: pauseExpiresAt.toISOString(),
        expires_at: null,
      })
      .eq('id', sessionId)
      .eq('status', 'drafting')
      .select()
      .maybeSingle();

    if (updateError) throw updateError;

    if (!updatedSession) {
      return res.status(409).json({ error: 'Draft could not be paused' });
    }

    res.status(200).json({ draftSession: updatedSession });
  } catch (error) {
    console.error('Error pausing draft:', error);
    res.status(500).json({ error: 'Failed to pause the draft' });
  }
});

router.post('/resume', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const userId = authReq.auth.userId;

  if (!userId) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const { sessionId } = req.body as { sessionId: string };

    if (!sessionId) {
      return res.status(400).json({ error: 'sessionId is required' });
    }

    const { data: session, error: sessionError } = await supabase
      .from('draft_sessions')
      .select('*')
      .eq('id', sessionId)
      .single();

    if (sessionError) {
      if (sessionError.code === 'PGRST116') {
        return res.status(404).json({ error: 'Draft session not found' });
      }
      throw sessionError;
    }

    if (session.status !== 'paused') {
      return res.status(400).json({ error: 'Draft is not paused' });
    }

    const { data: poolAdmin, error: poolAdminError } = await supabase
      .from('user_pools')
      .select('user_id')
      .eq('pool_id', session.pool_id)
      .eq('user_id', userId)
      .eq('role', 'admin')
      .maybeSingle();

    if (poolAdminError) throw poolAdminError;

    const pauseDeadline = session.pause_expires_at
      ? new Date(session.pause_expires_at).getTime()
      : null;
    const pauseExpired = pauseDeadline !== null && Date.now() >= pauseDeadline;

    if (!poolAdmin && !pauseExpired) {
      return res
        .status(403)
        .json({ error: 'Only the admin can resume the draft' });
    }

    const seconds =
      session.paused_remaining_seconds > 0
        ? session.paused_remaining_seconds
        : session.settings?.timePerPick || 60;
    const expiresAt = new Date(Date.now() + seconds * 1000);

    const { data: updatedSession, error: updateError } = await supabase
      .from('draft_sessions')
      .update({
        status: 'drafting',
        expires_at: expiresAt.toISOString(),
        paused_remaining_seconds: null,
        pause_expires_at: null,
      })
      .eq('id', sessionId)
      .eq('status', 'paused')
      .select()
      .maybeSingle();

    if (updateError) throw updateError;

    if (!updatedSession) {
      return res.status(409).json({ error: 'Draft could not be resumed' });
    }

    res.status(200).json({ draftSession: updatedSession });
  } catch (error) {
    console.error('Error resuming draft:', error);
    res.status(500).json({ error: 'Failed to resume the draft' });
  }
});

router.post('/pick', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const userId = authReq.auth.userId;

  if (!userId) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    const { session_id: sessionId, team_key: teamKey } = req.body as DraftPick;

    if (!sessionId || !teamKey) {
      return res.status(400).json({
        error: 'Session ID and Team Key are required to process pick',
      });
    }

    const { data: draftSession, error: errorFetchingDraft } = await supabase
      .from('draft_sessions')
      .select('*')
      .eq('id', sessionId)
      .single();

    if (errorFetchingDraft) {
      console.error(
        'Supabase error fetching draft session:',
        errorFetchingDraft,
      );
      return res.status(404).json({ error: 'Could not find a draft session' });
    }

    const {
      pick_order: pickOrder,
      current_pick_index: currentPickIndex,
      status,
    } = draftSession;

    if (status !== 'drafting')
      return res.status(400).json({ error: 'Draft is not currently active' });

    if (isAwaitingDraftStart(draftSession)) {
      return res
        .status(409)
        .json({ error: 'The draft countdown is still running' });
    }

    if (isPickRevealActive(draftSession)) {
      return res
        .status(409)
        .json({ error: 'The previous pick is still being shown' });
    }

    // Look up player for this Clerk user
    const { data: poolPlayer, error: getPoolPlayerError } = await supabase
      .from('pool_players')
      .select('*')
      .eq('user_id', userId)
      .eq('pool_id', draftSession.pool_id)
      .single();

    if (getPoolPlayerError) throw getPoolPlayerError;

    // Validate it's their turn
    if (pickOrder[currentPickIndex] !== poolPlayer.player_id)
      return res.status(403).json({ error: "It's not your turn" });

    // Validate team isn't already picked
    const { data: existingPick } = await supabase
      .from('draft_picks')
      .select('id')
      .eq('session_id', sessionId)
      .eq('team_key', teamKey)
      .maybeSingle();

    if (existingPick)
      return res
        .status(409)
        .json({ error: 'This team has already been picked' });

    const result = await executePick(
      sessionId,
      poolPlayer.player_id,
      teamKey,
      currentPickIndex,
      pickOrder,
      draftSession.pool_id,
      draftSession.settings,
    );

    // Return updated state
    res.status(200).json({
      message: 'Pick saved successfully',
      ...result,
    });
  } catch (error) {
    console.error('Error processing pick:', error);
    res.status(500).json({ error: 'Failed to process pick' });
  }
});

router.post('/auto-pick', async (req: Request, res: Response) => {
  const authReq = req as AuthenticatedRequest;
  const userId = authReq.auth.userId;
  const { sessionId } = req.body as { sessionId: string };

  if (!userId) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    if (!sessionId) {
      return res.status(400).json({ error: 'Session ID is required' });
    }

    const { data: draftSession, error: errorFetchingDraft } = await supabase
      .from('draft_sessions')
      .select('*')
      .eq('id', sessionId)
      .single();

    if (errorFetchingDraft || !draftSession) {
      return res.status(404).json({ error: 'Draft session not found' });
    }

    if (draftSession.status !== 'drafting') {
      return res.status(400).json({ error: 'Draft is not active' });
    }

    if (isAwaitingDraftStart(draftSession)) {
      return res
        .status(409)
        .json({ error: 'The draft countdown is still running' });
    }

    if (isPickRevealActive(draftSession)) {
      return res
        .status(409)
        .json({ error: 'The previous pick is still being shown' });
    }

    // Verify timer has expired
    const expiresAt = draftSession.expires_at
      ? new Date(draftSession.expires_at)
      : null;
    if (expiresAt && expiresAt > new Date()) {
      const snapshot = await loadCurrentDraft(sessionId);
      return res.status(400).json({
        error: 'Timer has not expired yet',
        updatedDraft: snapshot?.currentSession ?? draftSession,
        pick: snapshot?.latestPick ?? null,
      });
    }

    // Get the player whose turn it is
    const currentPlayerId =
      draftSession.pick_order[draftSession.current_pick_index];

    // Fetch pool and league data to find available teams
    const { data: pool } = await supabase
      .from('pools')
      .select('league')
      .eq('id', draftSession.pool_id)
      .single();

    if (!pool) return res.status(404).json({ error: 'Pool not found' });

    const leagueTeams = await getLeagueData(pool.league);
    const { data: existingPicks } = await supabase
      .from('draft_picks')
      .select('team_key')
      .eq('session_id', sessionId);

    const pickedKeys = new Set((existingPicks || []).map((p) => p.team_key));
    const availableTeams = leagueTeams.filter((t) => !pickedKeys.has(t.key));

    if (availableTeams.length === 0) {
      return res.status(400).json({ error: 'No teams available to pick' });
    }

    const randomTeam =
      availableTeams[Math.floor(Math.random() * availableTeams.length)];

    const result = await executePick(
      sessionId,
      currentPlayerId,
      randomTeam.key,
      draftSession.current_pick_index,
      draftSession.pick_order,
      draftSession.pool_id,
      draftSession.settings,
    );

    res.status(200).json({
      message: 'Auto-pick executed successfully',
      ...result,
    });
  } catch (error: any) {
    if (error?.code === '23505') {
      const snapshot = await loadCurrentDraft(sessionId);
      return res.status(200).json({
        message: 'Auto-pick already processed for this turn',
        updatedDraft: snapshot?.currentSession ?? null,
        pick: snapshot?.latestPick ?? null,
      });
    }
    console.error('Error in auto-pick:', error);
    res.status(500).json({ error: 'Failed to execute auto-pick' });
  }
});

router.post('/pause', async (req: Request, res: Response) => {
  
})

router.get('/pool/:poolId/session', async (req: Request, res: Response) => {
  const authRequest = req as AuthenticatedRequest;
  const userId = authRequest.auth?.userId;

  if (!userId) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const { poolId } = req.params;

    // Check if user is a member of this pool
    const { data: poolMember, error: poolMemberError } = await supabase
      .from('user_pools')
      .select('*')
      .eq('pool_id', poolId)
      .eq('user_id', userId)
      .maybeSingle();

    if (poolMemberError) {
      console.error('Error fetching pool member:', poolMemberError);
      return res
        .status(500)
        .json({ error: 'Failed to verify pool membership' });
    }

    if (!poolMember) {
      return res.status(403).json({ error: 'Not authorized for this pool' });
    }

    // Fetch active or latest draft session for this pool
    const { data: draftSession, error: sessionError } = await supabase
      .from('draft_sessions')
      .select('*')
      .eq('pool_id', poolId)
      .in('status', ['pre_draft', 'drafting', 'paused', 'completed'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (sessionError) {
      console.error('Error fetching pool draft session:', sessionError);
      return res.status(500).json({ error: 'Failed to fetch draft session' });
    }

    res.status(200).json({ draftSession });
  } catch (error) {
    console.error('Error in GET /pool/:poolId/session:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.patch('/session/:sessionId', async (req: Request, res: Response) => {
  const authRequest = req as AuthenticatedRequest;
  const userId = authRequest.auth?.userId;

  if (!userId) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const { sessionId } = req.params;
    const { settings, pickSequence, playerOrder } = req.body;

    const { data: session, error: sessionError } = await supabase
      .from('draft_sessions')
      .select('*')
      .eq('id', sessionId)
      .single();

    if (sessionError || !session) {
      return res.status(404).json({ error: 'Draft session not found' });
    }

    if (session.status !== 'pre_draft') {
      return res.status(400).json({
        error: 'Cannot update settings for a draft that has already started',
      });
    }

    // Validate the requester is the pool admin
    const { data: poolAdmin, error: poolAdminError } = await supabase
      .from('user_pools')
      .select('user_id')
      .eq('pool_id', session.pool_id)
      .eq('user_id', userId)
      .eq('role', 'admin')
      .maybeSingle();

    if (poolAdminError || !poolAdmin) {
      return res
        .status(403)
        .json({ error: 'Only the admin can update draft settings' });
    }

    const updatedSettings = {
      ...(session.settings || {}),
      ...(settings || {}),
      ...(playerOrder ? { playerOrder } : {}),
      ...(pickSequence ? { pickSequence } : {}),
    };

    const updatePayload: Record<string, any> = {
      settings: updatedSettings,
    };

    const { data: updatedSession, error: updateError } = await supabase
      .from('draft_sessions')
      .update(updatePayload)
      .eq('id', sessionId)
      .select()
      .single();

    if (updateError) {
      console.error('Supabase update draft_sessions error:', updateError);
      return res.status(500).json({
        error: updateError.message || 'Failed to update draft settings',
        details: updateError.details,
        code: updateError.code,
      });
    }

    res.status(200).json({ draftSession: updatedSession });
  } catch (error: any) {
    console.error('Error updating draft session settings:', error);
    res.status(500).json({
      error: error?.message || 'Failed to update draft settings',
      details: error?.details,
    });
  }
});

router.get('/session/:sessionId', async (req: Request, res: Response) => {
  const authRequest = req as AuthenticatedRequest;
  const userId = authRequest.auth.userId;

  if (!userId) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const { sessionId } = req.params;

    const { data: poolData, error: poolDataError } = await supabase
      .from('draft_sessions')
      .select('*')
      .eq('id', sessionId)
      .single();

    if (poolDataError)
      return res.status(500).json({ error: 'Failed to fetch draft session' });

    if (!poolData?.pool_id)
      return res
        .status(404)
        .json({ error: 'Could not find the Pool ID for this draft' });

    // Check if user is a pool member
    const { data: poolMember, error: poolMemberError } = await supabase
      .from('user_pools')
      .select('*')
      .eq('pool_id', poolData.pool_id)
      .eq('user_id', userId)
      .single();

    if (poolMemberError)
      return res.status(500).json({ error: 'failed to fetch pool member' });

    if (!poolMember)
      return res
        .status(403)
        .json({ error: "You're not authorized to access this draft" });

    res.status(200).json({ data: poolData });
  } catch (error) {
    console.error('Error fetching draft session:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/session/:sessionId/picks', async (req: Request, res: Response) => {
  const authRequest = req as AuthenticatedRequest;
  const userId = authRequest.auth.userId;

  if (!userId) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const { sessionId } = req.params;

    const { data: picks, error } = await supabase
      .from('draft_picks')
      .select('*')
      .eq('session_id', sessionId)
      .order('pick_number', { ascending: true });

    if (error) {
      return res.status(500).json({ error: 'Failed to fetch draft picks' });
    }

    res.status(200).json({ picks: picks || [] });
  } catch (error) {
    console.error('Error fetching draft picks:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
